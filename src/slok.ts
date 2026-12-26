import { VedicSlokResponse } from './types';
import { escapeHtml } from './telegram';

export const BG_BASE_URL = 'https://vedicscriptures.github.io';

export const CHAPTER_VERSE_COUNTS = [
  47, 72, 43, 42, 29, 47, 30, 28, 34, 42, 55, 20, 35, 27, 20, 24, 28, 78,
] as const;

export const TOTAL_VERSES = CHAPTER_VERSE_COUNTS.reduce((sum, count) => sum + count, 0);

export interface ChapterInfo {
  shortName: string;
  sanskrit: string;
  english: string;
}

export const CHAPTER_INFO: readonly ChapterInfo[] = [
  { shortName: 'Arjuna Vishada', sanskrit: 'Arjuna Vishada Yoga', english: 'Observing the Armies' },
  { shortName: 'Sankhya', sanskrit: 'Sankhya Yoga', english: 'Contents of the Gita Summarized' },
  { shortName: 'Karma', sanskrit: 'Karma Yoga', english: 'Path of Action' },
  { shortName: 'Jnana Karma', sanskrit: 'Jnana Karma Sanyasa Yoga', english: 'Transcendental Knowledge' },
  { shortName: 'Karma Sanyasa', sanskrit: 'Karma Sanyasa Yoga', english: 'Action and Renunciation' },
  { shortName: 'Dhyana', sanskrit: 'Dhyana Yoga', english: 'Path of Meditation' },
  { shortName: 'Jnana Vijnana', sanskrit: 'Jnana Vijnana Yoga', english: 'Knowledge of the Absolute' },
  { shortName: 'Aksara Brahma', sanskrit: 'Aksara Brahma Yoga', english: 'Attaining the Supreme' },
  { shortName: 'Raja Vidya', sanskrit: 'Raja Vidya Yoga', english: 'Confidential Knowledge' },
  { shortName: 'Vibhuti', sanskrit: 'Vibhuti Yoga', english: 'Opulence of the Absolute' },
  { shortName: 'Visvarupa', sanskrit: 'Visvarupa Darshana Yoga', english: 'The Universal Form' },
  { shortName: 'Bhakti', sanskrit: 'Bhakti Yoga', english: 'Devotional Service' },
  { shortName: 'Ksetra Ksetrajna', sanskrit: 'Ksetra Ksetrajna Vibhaga Yoga', english: 'Nature and Consciousness' },
  { shortName: 'Gunatraya', sanskrit: 'Gunatraya Vibhaga Yoga', english: 'The Three Modes of Nature' },
  { shortName: 'Purusottama', sanskrit: 'Purusottama Yoga', english: 'The Supreme Person' },
  { shortName: 'Daivasura', sanskrit: 'Daivasura Sampad Vibhaga Yoga', english: 'Divine and Demoniac Natures' },
  { shortName: 'Sraddhatraya', sanskrit: 'Sraddhatraya Vibhaga Yoga', english: 'Divisions of Faith' },
  { shortName: 'Moksha Sanyasa', sanskrit: 'Moksha Sanyasa Yoga', english: 'Perfection of Renunciation' },
];

export function getChapterInfo(chapter: number): ChapterInfo | undefined {
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > CHAPTER_INFO.length) {
    return undefined;
  }
  return CHAPTER_INFO[chapter - 1];
}

// Samples uniformly over all 701 verses instead of weighting short chapters equally with long ones.
export function getRandomChapterAndVerse(): { chapter: number; verse: number } {
  let index = Math.floor(Math.random() * TOTAL_VERSES);
  for (let i = 0; i < CHAPTER_VERSE_COUNTS.length; i++) {
    const count = CHAPTER_VERSE_COUNTS[i];
    if (index < count) {
      return { chapter: i + 1, verse: index + 1 };
    }
    index -= count;
  }
  return { chapter: 1, verse: 1 };
}

export function isValidChapterAndVerse(chapter: number, verse: number): boolean {
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > CHAPTER_VERSE_COUNTS.length) {
    return false;
  }
  const maxVerse = CHAPTER_VERSE_COUNTS[chapter - 1];
  return Number.isInteger(verse) && verse >= 1 && verse <= maxVerse;
}

export function getAdjacentVerse(
  chapter: number,
  verse: number,
  direction: 'prev' | 'next'
): { chapter: number; verse: number } | null {
  if (!isValidChapterAndVerse(chapter, verse)) return null;

  if (direction === 'prev') {
    if (verse > 1) return { chapter, verse: verse - 1 };
    if (chapter > 1) {
      return { chapter: chapter - 1, verse: CHAPTER_VERSE_COUNTS[chapter - 2] };
    }
    return null;
  }

  const maxVerse = CHAPTER_VERSE_COUNTS[chapter - 1];
  if (verse < maxVerse) return { chapter, verse: verse + 1 };
  if (chapter < CHAPTER_VERSE_COUNTS.length) {
    return { chapter: chapter + 1, verse: 1 };
  }
  return null;
}

export function parseCommand(text: string): { command: string; args: string } | null {
  const match = text.trim().match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  return {
    command: match[1].toLowerCase(),
    args: (match[2] ?? '').trim(),
  };
}

export function parseChapterAndVerse(text: string): { chapter: number; verse: number } | null {
  const trimmed = text.trim();
  const regex =
    /^(?:(?:bg|gita)\s+)?(?:(?:chapter|ch)\.?\s*)?(\d+)(?:\s*,\s*)?(?:\s*(?:[:\-/.]|(?:verse|slok|sloka|v|s)\.?)\s*|\s+)(\d+)$/i;
  const match = trimmed.match(regex);
  if (!match) return null;

  const chapter = parseInt(match[1], 10);
  const verse = parseInt(match[2], 10);
  if (Number.isNaN(chapter) || Number.isNaN(verse)) return null;
  return { chapter, verse };
}

export function parseChapterOnly(text: string): number | null {
  const match = text.trim().match(/^(?:chapter|ch)\.?\s*(\d+)$/i);
  if (!match) return null;
  const chapter = parseInt(match[1], 10);
  return Number.isNaN(chapter) ? null : chapter;
}

export function parseVerseOnly(text: string): number | null {
  const trimmed = text.trim();
  const regex = /^(?:(?:verse|slok|sloka|v|s|#)\.?\s*)?(\d+)$/i;
  const match = trimmed.match(regex);
  if (!match) return null;
  const verse = parseInt(match[1], 10);
  return Number.isNaN(verse) ? null : verse;
}

export async function fetchSlok(
  chapter: number | string,
  verse?: number | string
): Promise<VedicSlokResponse> {
  const path = verse !== undefined ? `slok/${chapter}/${verse}` : `slok/${chapter}`;
  const response = await fetch(`${BG_BASE_URL}/${path}`, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Failed to fetch slok: HTTP ${response.status} ${response.statusText}`);
  }
  return (await response.json()) as VedicSlokResponse;
}

export function getEnglishTranslation(res: VedicSlokResponse): string {
  return (
    res.gambir?.et ||
    res.siva?.et ||
    res.purohit?.et ||
    res.san?.et ||
    'Translation not available.'
  );
}

export function getHindiTranslation(res: VedicSlokResponse): string {
  return res.tej?.ht || 'अनुवाद उपलब्ध नहीं है।';
}

export function prepareSlokToSend(
  res: VedicSlokResponse,
  options: { includeTransliteration?: boolean } = {}
): string {
  const chapterNum = Number(res.chapter);
  const info = getChapterInfo(chapterNum);
  const hindi = getHindiTranslation(res);
  const english = getEnglishTranslation(res);

  const lines = [`<b>Chapter ${escapeHtml(String(res.chapter))} · Verse ${escapeHtml(String(res.verse))}</b>`];

  if (info) {
    lines.push(`<i>${escapeHtml(info.sanskrit)} — ${escapeHtml(info.english)}</i>`);
  }

  lines.push('', `<blockquote>${escapeHtml(res.slok.trim())}</blockquote>`);

  if (options.includeTransliteration && res.transliteration?.trim()) {
    lines.push('', `<i>${escapeHtml(res.transliteration.trim())}</i>`);
  }

  lines.push('', `<b>Hindi</b>`, escapeHtml(hindi.trim()));
  lines.push('', `<b>English</b>`, escapeHtml(english.trim()));

  return lines.join('\n');
}
