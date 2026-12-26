import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { describe, it, expect, vi, afterEach } from 'vitest';
import worker from '../src';
import {
  TOTAL_VERSES,
  getAdjacentVerse,
  getRandomChapterAndVerse,
  isValidChapterAndVerse,
  parseChapterAndVerse,
  parseChapterOnly,
  parseCommand,
  parseVerseOnly,
  prepareSlokToSend,
} from '../src/slok';
import {
  getChapterKeyboard,
  getHelpKeyboard,
  getSlokKeyboard,
  getVerseKeyboard,
} from '../src/keyboards';
import {
  SESSION_TTL_MS,
  clearUserSession,
  getUserChapter,
  getUserTransliteration,
  setUserChapter,
  setUserTransliteration,
} from '../src/session';
import { getHelpMessage, onCallbackQuery, onInlineQuery, onMessage } from '../src/handlers';
import { getWorkerBaseUrl } from '../src/index';
import {
  MAX_TELEGRAM_FILE_SIZE,
  encodeRfc5987,
  extractMedia,
  handleFileDownload,
  isValidTelegramFilePath,
  signFilePath,
  timingSafeEqual,
  verifyFileSignature,
} from '../src/proxy';
import {
  deleteWebhook,
  editMessageText,
  escapeHtml,
  getFileDownloadUrl,
  getProxyFileDownloadUrl,
  getTelegramApiUrl,
  sendPlainText,
  splitMessage,
} from '../src/telegram';
import { VedicSlokResponse } from '../src/types';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const SAMPLE_SLOK: VedicSlokResponse = {
  chapter: 2,
  verse: 47,
  slok: 'कर्मण्येवाधिकारस्ते मा फलेषु कदाचन।',
  transliteration: 'karmaṇy evādhikāras te mā phaleṣu kadācana',
  tej: { ht: 'कर्म करने में ही तुम्हारा अधिकार है, फल में कभी नहीं।' },
  gambir: {
    et: 'You have a right to perform your prescribed duty, but you are not entitled to the fruits of action.',
  },
};

function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return handler(urlStr, init);
  });
}

describe('Worker router and webhook security', () => {
  it('returns 404 for unhandled paths', async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request('http://example.com/unknown-route'), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(404);
  });

  it('returns JSON health check on GET /', async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request('http://example.com/'), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json');
    expect(await res.json()).toEqual({ ok: true, status: 'running' });
  });

  it('returns 405 for unsupported webhook HTTP methods', async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(
      new Request('http://example.com/', { method: 'DELETE' }),
      { ...env, SECRET: 's' },
      ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(405);
  });

  it('fails closed with 500 if SECRET is missing on POST /', async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(
      new Request('http://example.com/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ update_id: 1 }),
      }),
      { ...env, SECRET: '' },
      ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(500);
  });

  it('rejects webhook requests with 403 if secret is invalid or missing', async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(
      new Request('http://example.com/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'wrong',
        },
        body: JSON.stringify({ update_id: 1 }),
      }),
      { ...env, SECRET: 'expected' },
      ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(403);
  });

  it('accepts valid webhook requests with 200', async () => {
    mockFetch(async (url) => {
      if (url.includes('api.telegram.org')) {
        return new Response(JSON.stringify({ ok: true, result: {} }));
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const ctx = createExecutionContext();
    const res = await worker.fetch(
      new Request('http://example.com/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'my-secret',
        },
        body: JSON.stringify({
          update_id: 1,
          message: {
            message_id: 10,
            chat: { id: 12345, type: 'private' },
            date: 1600000000,
            text: '/help',
          },
        }),
      }),
      { ...env, SECRET: 'my-secret', TOKEN: 'mock-token' },
      ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('Ok');
  });

  it('returns 400 on invalid JSON payload', async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(
      new Request('http://example.com/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'test-secret',
        },
        body: 'invalid-json',
      }),
      { ...env, SECRET: 'test-secret' },
      ctx
    );
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(400);
  });

  it('protects /registerWebhook and /unRegisterWebhook with POST and admin auth', async () => {
    const calls: string[] = [];
    mockFetch(async (url) => {
      calls.push(url);
      return new Response(JSON.stringify({ ok: true, result: true }));
    });

    const testEnv = { ...env, TOKEN: 'tok', SECRET: 'wh-sec', ADMIN_SECRET: 'adm-sec' };

    const getRes = await worker.fetch(
      new Request('https://bot.example.com/registerWebhook'),
      testEnv,
      createExecutionContext()
    );
    expect(getRes.status).toBe(405);

    const noAuthRes = await worker.fetch(
      new Request('https://bot.example.com/unRegisterWebhook', { method: 'POST' }),
      testEnv,
      createExecutionContext()
    );
    expect(noAuthRes.status).toBe(403);

    const wrongRoleRes = await worker.fetch(
      new Request('https://bot.example.com/registerWebhook', {
        method: 'POST',
        headers: { Authorization: 'Bearer wh-sec' },
      }),
      testEnv,
      createExecutionContext()
    );
    expect(wrongRoleRes.status).toBe(403);

    const missingSecretRes = await worker.fetch(
      new Request('https://bot.example.com/registerWebhook', { method: 'POST' }),
      { ...env, TOKEN: 'tok' },
      createExecutionContext()
    );
    expect(missingSecretRes.status).toBe(500);

    const regRes = await worker.fetch(
      new Request('https://bot.example.com/registerWebhook', {
        method: 'POST',
        headers: { Authorization: 'Bearer adm-sec' },
      }),
      testEnv,
      createExecutionContext()
    );
    expect(regRes.status).toBe(200);
    expect(regRes.headers.get('Content-Type')).toBe('application/json');
    expect((await regRes.json()) as { ok: boolean }).toMatchObject({ ok: true });
    expect(calls.some((u) => u.endsWith('/setWebhook'))).toBe(true);
    expect(calls.some((u) => u.endsWith('/setMyCommands'))).toBe(true);

    calls.length = 0;
    const unregRes = await worker.fetch(
      new Request('https://bot.example.com/unRegisterWebhook', {
        method: 'POST',
        headers: { 'X-Admin-Secret': 'adm-sec' },
      }),
      testEnv,
      createExecutionContext()
    );
    expect(unregRes.status).toBe(200);
    expect(calls).toEqual(['https://api.telegram.org/bottok/deleteWebhook']);
  });
});

describe('Slok utilities and parsers', () => {
  it('sums chapter counts to 701 verses and samples uniformly', () => {
    expect(TOTAL_VERSES).toBe(701);

    const randomSpy = vi.spyOn(Math, 'random');
    randomSpy.mockReturnValueOnce(0);
    expect(getRandomChapterAndVerse()).toEqual({ chapter: 1, verse: 1 });

    randomSpy.mockReturnValueOnce(47 / TOTAL_VERSES);
    expect(getRandomChapterAndVerse()).toEqual({ chapter: 2, verse: 1 });

    randomSpy.mockReturnValueOnce(700 / TOTAL_VERSES);
    expect(getRandomChapterAndVerse()).toEqual({ chapter: 18, verse: 78 });
  });

  it('validates chapter and verse bounds including non-integers', () => {
    expect(isValidChapterAndVerse(1, 1)).toBe(true);
    expect(isValidChapterAndVerse(18, 78)).toBe(true);
    expect(isValidChapterAndVerse(0, 1)).toBe(false);
    expect(isValidChapterAndVerse(19, 1)).toBe(false);
    expect(isValidChapterAndVerse(1, 48)).toBe(false);
    expect(isValidChapterAndVerse(2.5, 1)).toBe(false);
    expect(isValidChapterAndVerse(2, NaN)).toBe(false);
  });

  it('computes adjacent verses across chapter boundaries', () => {
    expect(getAdjacentVerse(1, 1, 'prev')).toBeNull();
    expect(getAdjacentVerse(18, 78, 'next')).toBeNull();
    expect(getAdjacentVerse(1, 47, 'next')).toEqual({ chapter: 2, verse: 1 });
    expect(getAdjacentVerse(2, 1, 'prev')).toEqual({ chapter: 1, verse: 47 });
    expect(getAdjacentVerse(2, 47, 'prev')).toEqual({ chapter: 2, verse: 46 });
  });

  it('formats slok in escaped HTML with optional transliteration', () => {
    const html = prepareSlokToSend(
      { ...SAMPLE_SLOK, gambir: { et: 'Duty < action & "reward"' } },
      { includeTransliteration: true }
    );
    expect(html).toContain('<b>Chapter 2 · Verse 47</b>');
    expect(html).toContain('Sankhya Yoga');
    expect(html).toContain('<blockquote>कर्मण्येवाधिकारस्ते');
    expect(html).toContain('<i>karmaṇy evādhikāras te');
    expect(html).toContain('Duty &lt; action &amp; &quot;reward&quot;');

    const withoutTranslit = prepareSlokToSend(SAMPLE_SLOK, { includeTransliteration: false });
    expect(withoutTranslit).not.toContain('karmaṇy evādhikāras te');
  });

  it('parses commands strictly and strips bot mention suffix', () => {
    expect(parseCommand('/help')).toEqual({ command: 'help', args: '' });
    expect(parseCommand('/help@GitaJiBot')).toEqual({ command: 'help', args: '' });
    expect(parseCommand('/getSlok@GitaJiBot 2 47')).toEqual({ command: 'getslok', args: '2 47' });
    expect(parseCommand('/getslokfoo')).toEqual({ command: 'getslokfoo', args: '' });
    expect(parseCommand('2:47')).toBeNull();
  });

  it('parses chapter/verse, chapter-only, and verse-only expressions', () => {
    expect(parseChapterAndVerse('2 47')).toEqual({ chapter: 2, verse: 47 });
    expect(parseChapterAndVerse('2:47')).toEqual({ chapter: 2, verse: 47 });
    expect(parseChapterAndVerse('bg 2.47')).toEqual({ chapter: 2, verse: 47 });
    expect(parseChapterAndVerse('gita 2:47')).toEqual({ chapter: 2, verse: 47 });
    expect(parseChapterAndVerse('chapter 2 verse 47')).toEqual({ chapter: 2, verse: 47 });
    expect(parseChapterAndVerse('ch. 2, slok 47')).toEqual({ chapter: 2, verse: 47 });
    expect(parseChapterAndVerse('47')).toBeNull();

    expect(parseChapterOnly('chapter 2')).toBe(2);
    expect(parseChapterOnly('ch. 18')).toBe(18);
    expect(parseChapterOnly('2 47')).toBeNull();

    expect(parseVerseOnly('47')).toBe(47);
    expect(parseVerseOnly('#47')).toBe(47);
    expect(parseVerseOnly('verse 47')).toBe(47);
    expect(parseVerseOnly('hello')).toBeNull();
  });
});

describe('Keyboards and sessions', () => {
  it('builds chapter keyboard with 18 named chapters', () => {
    const kb = getChapterKeyboard();
    expect(kb.length).toBe(9);
    expect(kb.flat().length).toBe(18);
    expect(kb[0][0]).toEqual({ text: '1. Arjuna Vishada', callback_data: 'ch_1' });
    expect(kb[8][1]).toEqual({ text: '18. Moksha Sanyasa', callback_data: 'ch_18' });
  });

  it('paginates long chapters and omits pager on short chapters', () => {
    const ch12 = getVerseKeyboard(12);
    expect(ch12.flat().some((b) => b.callback_data?.startsWith('chp_'))).toBe(false);
    expect(ch12.flat().filter((b) => b.callback_data?.startsWith('v_')).length).toBe(20);

    const ch18Page0 = getVerseKeyboard(18, 0);
    expect(ch18Page0.flat().filter((b) => b.callback_data?.startsWith('v_')).length).toBe(24);
    expect(ch18Page0.flat().some((b) => b.callback_data === 'chp_18_1')).toBe(true);

    const ch18Page3 = getVerseKeyboard(18, 3);
    expect(ch18Page3.flat().filter((b) => b.callback_data?.startsWith('v_')).length).toBe(6);
    expect(ch18Page3.flat().some((b) => b.callback_data === 'chp_18_2')).toBe(true);
  });

  it('includes cross-chapter nav, transliteration toggle, and optional random button', () => {
    const boundary = getSlokKeyboard(1, 47, { showTransliteration: false, isRandom: true });
    const flat = boundary.flat();
    expect(flat.some((b) => b.callback_data === 'v_2_1' && b.text.includes('2:1'))).toBe(true);
    expect(flat.some((b) => b.callback_data === 't_1_47_1')).toBe(true);
    expect(flat.some((b) => b.callback_data === 'random_slok')).toBe(true);

    const first = getSlokKeyboard(1, 1);
    expect(first.flat().some((b) => b.text.startsWith('‹'))).toBe(false);
    expect(first.flat().some((b) => b.callback_data === 'random_slok')).toBe(false);
  });

  it('expires sessions after TTL and stores transliteration preference', () => {
    vi.useFakeTimers();
    const chatId = 424242;
    clearUserSession(chatId);

    setUserChapter(chatId, 2);
    setUserTransliteration(chatId, true);
    expect(getUserChapter(chatId)).toBe(2);
    expect(getUserTransliteration(chatId)).toBe(true);

    vi.advanceTimersByTime(SESSION_TTL_MS + 1);
    expect(getUserChapter(chatId)).toBeUndefined();
    expect(getUserTransliteration(chatId)).toBe(false);
  });
});

describe('Telegram client helpers', () => {
  it('builds URLs and encodes file download path segments', () => {
    expect(
      getTelegramApiUrl('tok', 'sendMessage', { chat_id: 1, text: 'hi' })
    ).toBe('https://api.telegram.org/bottok/sendMessage?chat_id=1&text=hi');
    expect(getFileDownloadUrl('tok', 'documents/file 1.pdf')).toBe(
      'https://api.telegram.org/file/bottok/documents/file%201.pdf'
    );
    expect(
      getProxyFileDownloadUrl('https://w.example.com', 'documents/file_1.pdf', 'a.pdf', {
        exp: 123,
        sig: 'abc',
      })
    ).toBe('https://w.example.com/file/documents/file_1.pdf/a.pdf?exp=123&sig=abc');
    expect(getWorkerBaseUrl(new URL('http://localhost:8787/'))).toBe('http://localhost:8787');
    expect(
      getWorkerBaseUrl(new URL('https://bot.workers.dev'), { WORKER_URL: 'https://custom.dev/' })
    ).toBe('https://custom.dev');
  });

  it('escapes HTML and splits messages over 4096 chars', () => {
    expect(escapeHtml(`<a href="x">&</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
    const longText = `${'a'.repeat(3000)}\n\n${'b'.repeat(2000)}`;
    const chunks = splitMessage(longText, 4096);
    expect(chunks.length).toBe(2);
    expect(chunks.every((c) => c.length <= 4096)).toBe(true);
  });

  it('uses POST JSON for sendPlainText and dedicated /deleteWebhook endpoint', async () => {
    const requests: Array<{ url: string; method: string; body: string }> = [];
    mockFetch(async (url, init) => {
      requests.push({ url, method: init?.method || 'GET', body: String(init?.body || '') });
      return new Response(JSON.stringify({ ok: true, result: {} }));
    });

    await sendPlainText('tok', 1, 'hello', 'HTML');
    await deleteWebhook('tok');

    expect(requests[0].method).toBe('POST');
    expect(requests[0].url).toBe('https://api.telegram.org/bottok/sendMessage');
    expect(JSON.parse(requests[0].body)).toEqual({ chat_id: 1, text: 'hello', parse_mode: 'HTML' });
    expect(requests[1].url).toBe('https://api.telegram.org/bottok/deleteWebhook');
  });

  it('treats Telegram "message is not modified" 400 as ok', async () => {
    mockFetch(async () =>
      new Response(
        JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: message is not modified' })
      )
    );
    const res = await editMessageText('tok', 1, 2, 'same');
    expect(res.ok).toBe(true);
  });
});

describe('Secure signed file proxy and media extraction', () => {
  const token = 'SECRET_BOT_TOKEN_12345';
  const signingSecret = 'proxy-signing-secret';

  it('validates Telegram file paths, RFC 5987 encoding, and timingSafeEqual', () => {
    expect(isValidTelegramFilePath('documents/file_0.pdf')).toBe(true);
    expect(isValidTelegramFilePath('../etc/passwd')).toBe(false);
    expect(isValidTelegramFilePath('documents/file_0.pdf?x=1')).toBe(false);
    expect(isValidTelegramFilePath('a/b/c')).toBe(false);
    expect(encodeRfc5987("it's (1)*")).toBe('it%27s%20%281%29%2A');
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
  });

  it('signs and verifies file paths with expiry', async () => {
    const { exp, sig } = await signFilePath('documents/file_0.pdf', signingSecret, 60, 1000);
    expect(await verifyFileSignature('documents/file_0.pdf', String(exp), sig, signingSecret, 1050)).toBe(true);
    expect(await verifyFileSignature('documents/file_0.pdf', String(exp), sig, signingSecret, 1061)).toBe(false);
    expect(await verifyFileSignature('documents/file_1.pdf', String(exp), sig, signingSecret, 1050)).toBe(false);
  });

  it('rejects malformed encoding, double-encoded traversal, and invalid signatures', async () => {
    const badUri = await handleFileDownload(new URL('https://bot.dev/file/%E0%A4%A'), token);
    expect(badUri.status).toBe(400);

    const doubleEncoded = await handleFileDownload(
      new URL('https://bot.dev/file?path=%252e%252e%2Fetc%2Fpasswd'),
      token
    );
    expect(doubleEncoded.status).toBe(400);

    const unsigned = await handleFileDownload(
      new URL('https://bot.dev/file/documents/file_0.pdf/a.pdf'),
      token,
      signingSecret
    );
    expect(unsigned.status).toBe(403);

    const methodRes = await worker.fetch(
      new Request('https://bot.dev/file/documents/file_0.pdf', { method: 'POST' }),
      { ...env, TOKEN: token, SECRET: signingSecret },
      createExecutionContext()
    );
    expect(methodRes.status).toBe(405);
  });

  it('streams valid signed file with nosniff and unicode Content-Disposition', async () => {
    let fetchedUrl = '';
    mockFetch(async (url) => {
      fetchedUrl = url;
      return new Response('PDF-BYTES', {
        status: 200,
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    });

    const { exp, sig } = await signFilePath('documents/file_0.pdf', signingSecret);
    const name = 'भगवद् गीता Chapter 1.pdf';
    const encoded = encodeRfc5987(name);
    const url = new URL(`https://bot.dev/file/documents/file_0.pdf/${encoded}?exp=${exp}&sig=${sig}`);
    const res = await handleFileDownload(url, token, signingSecret);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe('PDF-BYTES');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Disposition')).toContain(`filename*=UTF-8''${encoded}`);
    expect(fetchedUrl).toBe(`https://api.telegram.org/file/bot${token}/documents/file_0.pdf`);
  });

  it('handles upstream error and fetch exception cleanly', async () => {
    const spy = mockFetch(async () => new Response('missing', { status: 404 }));
    const res404 = await handleFileDownload(new URL('https://bot.dev/file/documents/missing.pdf'), token);
    expect(res404.status).toBe(404);

    spy.mockRejectedValueOnce(new Error('network down'));
    const res500 = await handleFileDownload(new URL('https://bot.dev/file/documents/err.pdf'), token);
    expect(res500.status).toBe(500);

    const noTok = await handleFileDownload(new URL('https://bot.dev/file/documents/a.pdf'), '');
    expect(noTok.status).toBe(500);
  });

  it('extracts media across photo, audio, video, voice, and sticker', () => {
    const base = { message_id: 1, chat: { id: 1, type: 'private' as const }, date: 1 };
    expect(
      extractMedia({
        ...base,
        photo: [
          { file_id: 'small', file_unique_id: 's', width: 100, height: 100 },
          { file_id: 'large', file_unique_id: 'l', width: 800, height: 800, file_size: 1024 },
        ],
      })
    ).toEqual({ fileId: 'large', fileSize: 1024, kind: 'photo' });
    expect(extractMedia({ ...base, audio: { file_id: 'a', file_unique_id: 'au', duration: 10, title: 'chant' } })?.fileName).toBe('chant');
    expect(extractMedia({ ...base, voice: { file_id: 'v', file_unique_id: 'vu', duration: 5 } })?.kind).toBe('voice');
    expect(extractMedia({ ...base, sticker: { file_id: 'st', file_unique_id: 'su', width: 512, height: 512 } })?.kind).toBe('sticker');
  });

  it('sends signed download link on document and rejects files over 20 MB', async () => {
    const sentBodies: string[] = [];
    mockFetch(async (url, init) => {
      if (url.includes('getFile')) {
        return new Response(
          JSON.stringify({ ok: true, result: { file_id: 'd1', file_unique_id: 'u1', file_path: 'documents/file_0.pdf' } })
        );
      }
      sentBodies.push(String(init?.body || ''));
      return new Response(JSON.stringify({ ok: true, result: {} }));
    });

    await onMessage(
      {
        message_id: 1,
        chat: { id: 10, type: 'private' },
        date: 1,
        document: { file_id: 'd1', file_unique_id: 'u1', file_name: 'notes.pdf', file_size: 100 },
      },
      token,
      'https://bot.example.com',
      signingSecret
    );
    const parsed = JSON.parse(sentBodies[0]) as { text: string };
    expect(parsed.text).toContain('https://bot.example.com/file/documents/file_0.pdf/notes.pdf?exp=');
    expect(parsed.text).toContain('&sig=');
    expect(parsed.text).not.toContain(token);

    sentBodies.length = 0;
    await onMessage(
      {
        message_id: 2,
        chat: { id: 10, type: 'private' },
        date: 1,
        document: { file_id: 'big', file_unique_id: 'u2', file_size: MAX_TELEGRAM_FILE_SIZE + 1 },
      },
      token,
      'https://bot.example.com',
      signingSecret
    );
    expect(JSON.parse(sentBodies[0]).text).toContain('20 MB');

    sentBodies.length = 0;
    await onMessage(
      {
        message_id: 3,
        chat: { id: 10, type: 'private' },
        date: 1,
        document: { file_id: 'd1', file_unique_id: 'u1', file_size: 100 },
      },
      token,
      ''
    );
    expect(JSON.parse(sentBodies[0]).text).toContain('not configured');
  });
});

describe('Message, callback, and inline handlers', () => {
  it('supports chapter callback -> plain verse reply with inline nav keyboard', async () => {
    const chatId = 55555;
    clearUserSession(chatId);
    const sent: Array<{ url: string; body: string }> = [];

    mockFetch(async (url, init) => {
      if (url.includes('vedicscriptures.github.io/slok/2/47')) {
        return new Response(JSON.stringify(SAMPLE_SLOK));
      }
      sent.push({ url, body: String(init?.body || '') });
      return new Response(JSON.stringify({ ok: true, result: {} }));
    });

    await onCallbackQuery(
      {
        id: 'cb1',
        from: { id: 1, is_bot: false, first_name: 'Reader' },
        message: { message_id: 10, chat: { id: chatId, type: 'private' }, date: 1 },
        data: 'ch_2',
      },
      'tok'
    );
    expect(getUserChapter(chatId)).toBe(2);

    sent.length = 0;
    await onMessage(
      { message_id: 11, chat: { id: chatId, type: 'private' }, date: 2, text: '47' },
      'tok'
    );

    const sendCall = sent.find((s) => s.url.endsWith('/sendMessage'));
    expect(sendCall).toBeDefined();
    const body = JSON.parse(sendCall!.body);
    expect(body.parse_mode).toBe('HTML');
    expect(body.text).toContain('कर्मण्येवाधिकारस्ते');
    expect(body.reply_markup.inline_keyboard.flat().some((b: { callback_data: string }) => b.callback_data === 'v_2_48')).toBe(true);
    clearUserSession(chatId);
  });

  it('rejects invalid ch_ callbacks and toggles transliteration via t_ callback', async () => {
    const chatId = 55556;
    clearUserSession(chatId);
    const sent: Array<{ url: string; body: string }> = [];

    mockFetch(async (url, init) => {
      if (url.includes('vedicscriptures.github.io/slok/2/47')) {
        return new Response(JSON.stringify(SAMPLE_SLOK));
      }
      sent.push({ url, body: String(init?.body || '') });
      return new Response(JSON.stringify({ ok: true, result: {} }));
    });

    await onCallbackQuery(
      {
        id: 'bad1',
        from: { id: 1, is_bot: false, first_name: 'Reader' },
        message: { message_id: 1, chat: { id: chatId, type: 'private' }, date: 1 },
        data: 'ch_99',
      },
      'tok'
    );
    expect(getUserChapter(chatId)).toBeUndefined();

    await onCallbackQuery(
      {
        id: 't1',
        from: { id: 1, is_bot: false, first_name: 'Reader' },
        message: { message_id: 1, chat: { id: chatId, type: 'private' }, date: 1 },
        data: 't_2_47_1',
      },
      'tok'
    );
    expect(getUserChapter(chatId)).toBe(2);
    expect(getUserTransliteration(chatId)).toBe(true);

    const editCall = sent.find((s) => s.url.endsWith('/editMessageText'));
    expect(editCall?.body).toContain('karmaṇy evādhikāras te');
    clearUserSession(chatId);
  });

  it('handles group @bot commands, unknown /getslokfoo, reply chapter lookup, and help', async () => {
    const sent: string[] = [];
    mockFetch(async (url, init) => {
      if (url.includes('vedicscriptures.github.io/slok/2/47')) {
        return new Response(JSON.stringify(SAMPLE_SLOK));
      }
      if (url.endsWith('/sendMessage')) sent.push(String(init?.body || ''));
      return new Response(JSON.stringify({ ok: true, result: {} }));
    });

    await onMessage(
      { message_id: 1, chat: { id: 70, type: 'group' }, date: 1, text: '/help@GitaBot' },
      'tok'
    );
    expect(JSON.parse(sent[0]).text).toBe(getHelpMessage());
    expect(getHelpKeyboard().flat().length).toBe(2);

    sent.length = 0;
    await onMessage(
      { message_id: 2, chat: { id: 70, type: 'group' }, date: 1, text: '/getslokfoo' },
      'tok'
    );
    expect(JSON.parse(sent[0]).text).toContain('Unknown command');

    sent.length = 0;
    await onMessage(
      {
        message_id: 3,
        chat: { id: 71, type: 'private' },
        date: 1,
        text: '47',
        reply_to_message: {
          message_id: 2,
          chat: { id: 71, type: 'private' },
          date: 1,
          text: 'Chapter 2 · Verse 1',
        },
      },
      'tok'
    );
    expect(JSON.parse(sent[0]).text).toContain('कर्मण्येवाधिकारस्ते');
  });

  it('handles inline queries for valid sloks and invalid input', async () => {
    const sent: string[] = [];
    mockFetch(async (url, init) => {
      if (url.includes('vedicscriptures.github.io/slok/2/47')) {
        return new Response(JSON.stringify(SAMPLE_SLOK));
      }
      if (url.endsWith('/answerInlineQuery')) sent.push(String(init?.body || ''));
      return new Response(JSON.stringify({ ok: true, result: true }));
    });

    await onInlineQuery(
      { id: 'iq1', from: { id: 1, is_bot: false, first_name: 'Reader' }, query: '2:47', offset: '' },
      'tok'
    );
    const valid = JSON.parse(sent[0]);
    expect(valid.results.length).toBe(1);
    expect(valid.results[0].title).toBe('Bhagavad Gita 2:47');

    sent.length = 0;
    await onInlineQuery(
      { id: 'iq2', from: { id: 1, is_bot: false, first_name: 'Reader' }, query: 'nope', offset: '' },
      'tok'
    );
    expect(JSON.parse(sent[0]).results).toEqual([]);
  });
});
