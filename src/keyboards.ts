import { TelegramInlineKeyboardButton } from './types';
import { CHAPTER_INFO, CHAPTER_VERSE_COUNTS, getAdjacentVerse } from './slok';

export const VERSES_PER_PAGE = 24;

export function getHelpKeyboard(): TelegramInlineKeyboardButton[][] {
  return [
    [
      { text: 'Browse Chapters', callback_data: 'back_to_chapters' },
      { text: 'Random Slok', callback_data: 'random_slok' },
    ],
  ];
}

export function getChapterKeyboard(): TelegramInlineKeyboardButton[][] {
  const keyboard: TelegramInlineKeyboardButton[][] = [];
  let row: TelegramInlineKeyboardButton[] = [];

  for (let ch = 1; ch <= CHAPTER_INFO.length; ch++) {
    row.push({
      text: `${ch}. ${CHAPTER_INFO[ch - 1].shortName}`,
      callback_data: `ch_${ch}`,
    });

    if (row.length === 2 || ch === CHAPTER_INFO.length) {
      keyboard.push(row);
      row = [];
    }
  }

  return keyboard;
}

export function getVerseKeyboard(
  chapter: number,
  page = 0
): TelegramInlineKeyboardButton[][] {
  const maxVerse = CHAPTER_VERSE_COUNTS[chapter - 1] ?? 47;
  const totalPages = Math.max(1, Math.ceil(maxVerse / VERSES_PER_PAGE));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const start = safePage * VERSES_PER_PAGE + 1;
  const end = Math.min(maxVerse, start + VERSES_PER_PAGE - 1);

  const keyboard: TelegramInlineKeyboardButton[][] = [];
  let row: TelegramInlineKeyboardButton[] = [];

  for (let v = start; v <= end; v++) {
    row.push({
      text: `${v}`,
      callback_data: `v_${chapter}_${v}`,
    });

    if (row.length === 6 || v === end) {
      keyboard.push(row);
      row = [];
    }
  }

  if (totalPages > 1) {
    const pagerRow: TelegramInlineKeyboardButton[] = [];
    if (safePage > 0) {
      pagerRow.push({
        text: '‹ Prev',
        callback_data: `chp_${chapter}_${safePage - 1}`,
      });
    }
    pagerRow.push({
      text: `${safePage + 1} / ${totalPages}`,
      callback_data: 'noop',
    });
    if (safePage < totalPages - 1) {
      pagerRow.push({
        text: 'Next ›',
        callback_data: `chp_${chapter}_${safePage + 1}`,
      });
    }
    keyboard.push(pagerRow);
  }

  keyboard.push([
    { text: '« All Chapters', callback_data: 'back_to_chapters' },
  ]);

  return keyboard;
}

export interface SlokKeyboardOptions {
  showTransliteration?: boolean;
  isRandom?: boolean;
}

export function getSlokKeyboard(
  chapter: number,
  verse: number,
  options: SlokKeyboardOptions = {}
): TelegramInlineKeyboardButton[][] {
  const keyboard: TelegramInlineKeyboardButton[][] = [];
  const prev = getAdjacentVerse(chapter, verse, 'prev');
  const next = getAdjacentVerse(chapter, verse, 'next');

  const navRow: TelegramInlineKeyboardButton[] = [];
  if (prev) {
    navRow.push({
      text: prev.chapter === chapter ? `‹ ${prev.verse}` : `‹ ${prev.chapter}:${prev.verse}`,
      callback_data: `v_${prev.chapter}_${prev.verse}`,
    });
  }
  if (next) {
    navRow.push({
      text: next.chapter === chapter ? `${next.verse} ›` : `${next.chapter}:${next.verse} ›`,
      callback_data: `v_${next.chapter}_${next.verse}`,
    });
  }
  if (navRow.length > 0) {
    keyboard.push(navRow);
  }

  const nextTranslit = options.showTransliteration ? 0 : 1;
  const utilityRow: TelegramInlineKeyboardButton[] = [
    {
      text: options.showTransliteration ? 'Hide Transliteration' : 'Show Transliteration',
      callback_data: `t_${chapter}_${verse}_${nextTranslit}`,
    },
  ];
  if (options.isRandom) {
    utilityRow.push({
      text: 'Another Random',
      callback_data: 'random_slok',
    });
  }
  keyboard.push(utilityRow);

  keyboard.push([
    { text: `Chapter ${chapter}`, callback_data: `ch_${chapter}` },
    { text: 'All Chapters', callback_data: 'back_to_chapters' },
  ]);

  return keyboard;
}
