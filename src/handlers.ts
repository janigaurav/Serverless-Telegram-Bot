import {
  TelegramCallbackQuery,
  TelegramInlineQuery,
  TelegramMessage,
  TelegramUpdate,
  TelegramApiResponse,
} from './types';
import {
  answerCallbackQuery,
  answerInlineQuery,
  editMessageText,
  getFile,
  getProxyFileDownloadUrl,
  sendMessageWithMarkup,
  sendPlainText,
} from './telegram';
import {
  CHAPTER_VERSE_COUNTS,
  fetchSlok,
  getChapterInfo,
  getEnglishTranslation,
  getRandomChapterAndVerse,
  isValidChapterAndVerse,
  parseChapterAndVerse,
  parseChapterOnly,
  parseCommand,
  parseVerseOnly,
  prepareSlokToSend,
} from './slok';
import {
  getChapterKeyboard,
  getHelpKeyboard,
  getSlokKeyboard,
  getVerseKeyboard,
} from './keyboards';
import {
  getUserChapter,
  getUserTransliteration,
  setUserChapter,
  setUserTransliteration,
} from './session';
import {
  DEFAULT_FILE_URL_TTL_SECONDS,
  MAX_TELEGRAM_FILE_SIZE,
  extractMedia,
  signFilePath,
} from './proxy';

export function getHelpMessage(): string {
  return [
    '<b>Bhagavad Gita &amp; File Utility Bot</b>',
    '',
    '<b>Commands</b>',
    '/getslok — pick a chapter (1–18)',
    '/getslok 2 — browse verses in chapter 2',
    '/getslok 2 47 — fetch a specific slok',
    '/randomslok — fetch a random slok',
    '/help — show this guide',
    '',
    '<b>Shortcuts</b>',
    'Send <code>2:47</code>, <code>2 47</code>, <code>2.47</code>, <code>bg 2:47</code>, or <code>ch 2 v 47</code> directly.',
    'After selecting a chapter (remembered for 30 minutes), send just a verse number such as <code>47</code>, <code>verse 47</code>, or <code>#47</code>.',
    'Reply to any slok with a verse number to jump within that chapter.',
    'Type the bot handle followed by <code>2:47</code> inline in any chat to share a slok.',
    '',
    '<b>Files</b>',
    'Send a document, photo, audio, video, voice note, or sticker (up to 20 MB) to get a download link without exposing the bot token.',
  ].join('\n');
}

function getChapterPromptText(chapter: number): string {
  const maxVerse = CHAPTER_VERSE_COUNTS[chapter - 1] ?? 47;
  const info = getChapterInfo(chapter);
  const title = info ? `Chapter ${chapter}: ${info.sanskrit}` : `Chapter ${chapter}`;
  return `<b>${title}</b> (${maxVerse} verses)\nTap a verse or type a number (1–${maxVerse}):`;
}

async function sendSlokResponse(
  token: string,
  chatId: number,
  chapter: number,
  verse: number,
  options: { messageId?: number; isRandom?: boolean; showTransliteration?: boolean } = {}
): Promise<TelegramApiResponse> {
  const slokData = await fetchSlok(chapter, verse);
  const showTransliteration =
    options.showTransliteration ?? getUserTransliteration(chatId);
  const text = prepareSlokToSend(slokData, { includeTransliteration: showTransliteration });
  const markup = {
    inline_keyboard: getSlokKeyboard(chapter, verse, {
      showTransliteration,
      isRandom: options.isRandom,
    }),
  };

  if (options.messageId) {
    return editMessageText(token, chatId, options.messageId, text, markup, 'HTML');
  }
  return sendMessageWithMarkup(token, chatId, text, markup, 'HTML');
}

export async function onUpdate(
  update: TelegramUpdate,
  token: string,
  workerBaseUrl?: string,
  signingSecret?: string
): Promise<void> {
  if (update.message) {
    await onMessage(update.message, token, workerBaseUrl, signingSecret);
  } else if (update.callback_query) {
    await onCallbackQuery(update.callback_query, token);
  } else if (update.inline_query) {
    await onInlineQuery(update.inline_query, token);
  }
}

export async function onInlineQuery(
  inlineQuery: TelegramInlineQuery,
  token: string
): Promise<TelegramApiResponse> {
  const raw = inlineQuery.query.trim();
  let target: { chapter: number; verse: number } | null = null;

  if (!raw || raw.toLowerCase() === 'random') {
    target = getRandomChapterAndVerse();
  } else {
    const parsed = parseChapterAndVerse(raw);
    if (parsed && isValidChapterAndVerse(parsed.chapter, parsed.verse)) {
      target = parsed;
    }
  }

  if (!target) {
    return answerInlineQuery(token, inlineQuery.id, [], 60);
  }

  try {
    const slokData = await fetchSlok(target.chapter, target.verse);
    const messageText = prepareSlokToSend(slokData, { includeTransliteration: false });
    const english = getEnglishTranslation(slokData);
    const description = english.length > 120 ? `${english.slice(0, 117)}…` : english;

    return answerInlineQuery(
      token,
      inlineQuery.id,
      [
        {
          type: 'article',
          id: `${target.chapter}_${target.verse}`,
          title: `Bhagavad Gita ${target.chapter}:${target.verse}`,
          description,
          input_message_content: {
            message_text: messageText,
            parse_mode: 'HTML',
          },
        },
      ],
      raw && raw.toLowerCase() !== 'random' ? 3600 : 0
    );
  } catch (err) {
    console.error('Error handling inline query:', err instanceof Error ? err.message : String(err));
    return answerInlineQuery(token, inlineQuery.id, [], 10);
  }
}

export async function onCallbackQuery(
  callbackQuery: TelegramCallbackQuery,
  token: string
): Promise<void> {
  const data = callbackQuery.data;
  const chatId = callbackQuery.message?.chat.id;
  const messageId = callbackQuery.message?.message_id;

  if (chatId === undefined || !data || data === 'noop') {
    await answerCallbackQuery(token, callbackQuery.id);
    return;
  }

  if (data === 'back_to_chapters') {
    const text = 'Select a Bhagavad Gita chapter:';
    const markup = { inline_keyboard: getChapterKeyboard() };
    await Promise.all([
      answerCallbackQuery(token, callbackQuery.id),
      messageId
        ? editMessageText(token, chatId, messageId, text, markup)
        : sendMessageWithMarkup(token, chatId, text, markup),
    ]);
    return;
  }

  if (data === 'help') {
    const helpText = getHelpMessage();
    const markup = { inline_keyboard: getHelpKeyboard() };
    await Promise.all([
      answerCallbackQuery(token, callbackQuery.id),
      messageId
        ? editMessageText(token, chatId, messageId, helpText, markup, 'HTML')
        : sendMessageWithMarkup(token, chatId, helpText, markup, 'HTML'),
    ]);
    return;
  }

  if (data === 'random_slok') {
    const { chapter, verse } = getRandomChapterAndVerse();
    setUserChapter(chatId, chapter);
    const ack = answerCallbackQuery(token, callbackQuery.id);
    try {
      await Promise.all([
        ack,
        sendSlokResponse(token, chatId, chapter, verse, { messageId, isRandom: true }),
      ]);
    } catch (err) {
      await ack;
      console.error('Error fetching random slok:', err instanceof Error ? err.message : String(err));
      const errorText = 'Could not fetch a random slok right now. Please try again.';
      if (messageId) {
        await editMessageText(token, chatId, messageId, errorText);
      } else {
        await sendPlainText(token, chatId, errorText);
      }
    }
    return;
  }

  const chapterMatch = data.match(/^ch_(\d+)$/);
  if (chapterMatch) {
    const chapterNum = Number(chapterMatch[1]);
    if (!Number.isInteger(chapterNum) || chapterNum < 1 || chapterNum > CHAPTER_VERSE_COUNTS.length) {
      await answerCallbackQuery(token, callbackQuery.id, 'Invalid chapter.');
      return;
    }

    setUserChapter(chatId, chapterNum);
    const text = getChapterPromptText(chapterNum);
    const markup = { inline_keyboard: getVerseKeyboard(chapterNum, 0) };
    await Promise.all([
      answerCallbackQuery(token, callbackQuery.id),
      messageId
        ? editMessageText(token, chatId, messageId, text, markup, 'HTML')
        : sendMessageWithMarkup(token, chatId, text, markup, 'HTML'),
    ]);
    return;
  }

  const pageMatch = data.match(/^chp_(\d+)_(\d+)$/);
  if (pageMatch) {
    const chapterNum = Number(pageMatch[1]);
    const page = Number(pageMatch[2]);
    if (!Number.isInteger(chapterNum) || chapterNum < 1 || chapterNum > CHAPTER_VERSE_COUNTS.length) {
      await answerCallbackQuery(token, callbackQuery.id, 'Invalid chapter.');
      return;
    }

    setUserChapter(chatId, chapterNum);
    const text = getChapterPromptText(chapterNum);
    const markup = { inline_keyboard: getVerseKeyboard(chapterNum, page) };
    await Promise.all([
      answerCallbackQuery(token, callbackQuery.id),
      messageId
        ? editMessageText(token, chatId, messageId, text, markup, 'HTML')
        : sendMessageWithMarkup(token, chatId, text, markup, 'HTML'),
    ]);
    return;
  }

  const translitMatch = data.match(/^t_(\d+)_(\d+)_(0|1)$/);
  if (translitMatch) {
    const chapter = Number(translitMatch[1]);
    const verse = Number(translitMatch[2]);
    const showTransliteration = translitMatch[3] === '1';
    if (!isValidChapterAndVerse(chapter, verse)) {
      await answerCallbackQuery(token, callbackQuery.id, 'Invalid verse.');
      return;
    }

    setUserChapter(chatId, chapter);
    setUserTransliteration(chatId, showTransliteration);
    const ack = answerCallbackQuery(token, callbackQuery.id);
    try {
      await Promise.all([
        ack,
        sendSlokResponse(token, chatId, chapter, verse, {
          messageId,
          showTransliteration,
        }),
      ]);
    } catch (err) {
      await ack;
      console.error('Error toggling transliteration:', err instanceof Error ? err.message : String(err));
    }
    return;
  }

  const verseMatch = data.match(/^v_(\d+)_(\d+)$/);
  if (verseMatch) {
    const chapter = Number(verseMatch[1]);
    const verse = Number(verseMatch[2]);
    if (!isValidChapterAndVerse(chapter, verse)) {
      await answerCallbackQuery(token, callbackQuery.id, 'Invalid verse.');
      return;
    }

    setUserChapter(chatId, chapter);
    const ack = answerCallbackQuery(token, callbackQuery.id);
    try {
      await Promise.all([
        ack,
        sendSlokResponse(token, chatId, chapter, verse, { messageId }),
      ]);
    } catch (err) {
      await ack;
      console.error('Error fetching slok:', err instanceof Error ? err.message : String(err));
      const errorText = 'Could not fetch that slok right now. Please try again.';
      if (messageId) {
        await editMessageText(token, chatId, messageId, errorText);
      } else {
        await sendPlainText(token, chatId, errorText);
      }
    }
    return;
  }

  await answerCallbackQuery(token, callbackQuery.id);
}

export async function onMessage(
  message: TelegramMessage,
  token: string,
  workerBaseUrl?: string,
  signingSecret?: string
): Promise<TelegramApiResponse | undefined> {
  const chatId = message.chat?.id;
  let replyText = '';

  try {
    const media = extractMedia(message);
    if (media) {
      if (media.fileSize && media.fileSize > MAX_TELEGRAM_FILE_SIZE) {
        replyText = 'Telegram Bot API only allows downloading files up to 20 MB.';
      } else if (!workerBaseUrl) {
        replyText = 'File proxy URL is not configured on the server.';
      } else {
        const fileData = await getFile(token, media.fileId);
        if (fileData.ok && fileData.result?.file_path) {
          const filePath = fileData.result.file_path;
          const signature = signingSecret
            ? await signFilePath(filePath, signingSecret, DEFAULT_FILE_URL_TTL_SECONDS)
            : undefined;
          const fileUrl = getProxyFileDownloadUrl(
            workerBaseUrl,
            filePath,
            media.fileName,
            signature
          );
          replyText = signature
            ? `Here is your file (link expires in 24h): ${fileUrl}`
            : `Here is your file: ${fileUrl}`;
        } else {
          replyText = 'Could not retrieve file details from Telegram.';
        }
      }
    } else if (message.text) {
      const trimmed = message.text.trim();
      const parsedCmd = parseCommand(trimmed);

      if (parsedCmd) {
        if (parsedCmd.command === 'start' || parsedCmd.command === 'help') {
          const helpText = getHelpMessage();
          if (chatId !== undefined) {
            return sendMessageWithMarkup(
              token,
              chatId,
              helpText,
              { inline_keyboard: getHelpKeyboard() },
              'HTML'
            );
          }
          replyText = helpText;
        } else if (parsedCmd.command === 'randomslok') {
          const { chapter, verse } = getRandomChapterAndVerse();
          if (chatId !== undefined) {
            setUserChapter(chatId, chapter);
            return sendSlokResponse(token, chatId, chapter, verse, { isRandom: true });
          }
        } else if (parsedCmd.command === 'getslok') {
          const parts = parsedCmd.args ? parsedCmd.args.split(/\s+/) : [];

          if (parts.length === 0) {
            if (chatId !== undefined) {
              return sendMessageWithMarkup(token, chatId, 'Select a Bhagavad Gita chapter:', {
                inline_keyboard: getChapterKeyboard(),
              });
            }
            return;
          }

          if (parts.length === 1) {
            const num = /^\d+$/.test(parts[0]) ? Number(parts[0]) : NaN;
            if (Number.isInteger(num) && num >= 1 && num <= CHAPTER_VERSE_COUNTS.length) {
              if (chatId !== undefined) {
                setUserChapter(chatId, num);
                return sendMessageWithMarkup(
                  token,
                  chatId,
                  getChapterPromptText(num),
                  { inline_keyboard: getVerseKeyboard(num, 0) },
                  'HTML'
                );
              }
              return;
            }

            const activeChapter = chatId !== undefined ? getUserChapter(chatId) : undefined;
            if (activeChapter && isValidChapterAndVerse(activeChapter, num)) {
              return sendSlokResponse(token, chatId!, activeChapter, num);
            }
            replyText = `Invalid chapter "${parts[0]}". Choose a chapter between 1 and 18 (for example, /getslok 2 47).`;
          } else {
            const chapter = /^\d+$/.test(parts[0]) ? Number(parts[0]) : NaN;
            const verse = /^\d+$/.test(parts[1]) ? Number(parts[1]) : NaN;

            if (!isValidChapterAndVerse(chapter, verse)) {
              replyText =
                'Invalid chapter or verse. Enter a chapter (1–18) and valid verse (for example, /getslok 2 47).';
            } else if (chatId !== undefined) {
              setUserChapter(chatId, chapter);
              return sendSlokResponse(token, chatId, chapter, verse);
            }
          }
        } else {
          replyText = 'Unknown command. Send /help to see available commands.';
        }
      } else {
        const chAndVerse = parseChapterAndVerse(trimmed);
        if (chAndVerse) {
          if (isValidChapterAndVerse(chAndVerse.chapter, chAndVerse.verse)) {
            if (chatId !== undefined) {
              setUserChapter(chatId, chAndVerse.chapter);
              return sendSlokResponse(token, chatId, chAndVerse.chapter, chAndVerse.verse);
            }
          } else {
            const maxVerse = CHAPTER_VERSE_COUNTS[chAndVerse.chapter - 1];
            replyText = maxVerse
              ? `Invalid verse ${chAndVerse.verse} for Chapter ${chAndVerse.chapter}. Enter 1–${maxVerse}.`
              : `Invalid chapter ${chAndVerse.chapter}. Enter a chapter between 1 and 18.`;
          }
        } else {
          const verseOnly = parseVerseOnly(trimmed);
          if (verseOnly !== null) {
            let chapter: number | undefined;
            const replyTextSource = message.reply_to_message?.text;
            if (replyTextSource) {
              const match = replyTextSource.match(/Chapter\s+(\d+)/i);
              if (match) chapter = Number(match[1]);
            }
            if (!chapter && chatId !== undefined) {
              chapter = getUserChapter(chatId);
            }

            if (chapter) {
              if (isValidChapterAndVerse(chapter, verseOnly)) {
                if (chatId !== undefined) {
                  setUserChapter(chatId, chapter);
                  return sendSlokResponse(token, chatId, chapter, verseOnly);
                }
              } else {
                const maxVerse = CHAPTER_VERSE_COUNTS[chapter - 1] ?? 47;
                replyText = `Invalid verse ${verseOnly} for Chapter ${chapter}. Enter 1–${maxVerse}.`;
              }
            } else if (chatId !== undefined) {
              return sendMessageWithMarkup(
                token,
                chatId,
                `No active chapter for verse ${verseOnly}. Pick a chapter below or send "2:${verseOnly}".`,
                { inline_keyboard: getChapterKeyboard() }
              );
            }
          } else {
            const chOnly = parseChapterOnly(trimmed);
            if (chOnly !== null) {
              if (chOnly >= 1 && chOnly <= CHAPTER_VERSE_COUNTS.length) {
                if (chatId !== undefined) {
                  setUserChapter(chatId, chOnly);
                  return sendMessageWithMarkup(
                    token,
                    chatId,
                    getChapterPromptText(chOnly),
                    { inline_keyboard: getVerseKeyboard(chOnly, 0) },
                    'HTML'
                  );
                }
              } else {
                replyText = `Invalid chapter "${chOnly}". Choose a chapter between 1 and 18.`;
              }
            } else {
              replyText = 'Unsupported message. Send /help to see available commands.';
            }
          }
        }
      }
    } else {
      replyText = 'Unsupported message type. Send /help to see available commands.';
    }
  } catch (err) {
    console.error('Error handling message:', err instanceof Error ? err.message : String(err));
    replyText = 'Something went wrong while processing your request.';
  }

  if (chatId !== undefined && replyText) {
    return sendPlainText(token, chatId, replyText);
  }
}
