export interface UserSession {
  chapter: number;
  showTransliteration?: boolean;
  updatedAt: number;
}

export const SESSION_TTL_MS = 30 * 60 * 1000;
const PRUNE_THRESHOLD = 64;

// Isolate-local memory only; sessions reset on Worker cold start or isolate change.
const userSessions = new Map<number, UserSession>();

function pruneExpiredSessions(now: number): void {
  for (const [chatId, session] of userSessions) {
    if (now - session.updatedAt > SESSION_TTL_MS) {
      userSessions.delete(chatId);
    }
  }
}

function getActiveSession(chatId: number): UserSession | undefined {
  const session = userSessions.get(chatId);
  if (!session) return undefined;
  if (Date.now() - session.updatedAt > SESSION_TTL_MS) {
    userSessions.delete(chatId);
    return undefined;
  }
  return session;
}

export function setUserChapter(chatId: number, chapter: number): void {
  const now = Date.now();
  if (userSessions.size >= PRUNE_THRESHOLD) {
    pruneExpiredSessions(now);
  }
  const existing = getActiveSession(chatId);
  userSessions.set(chatId, {
    chapter,
    showTransliteration: existing?.showTransliteration ?? false,
    updatedAt: now,
  });
}

export function getUserChapter(chatId: number): number | undefined {
  return getActiveSession(chatId)?.chapter;
}

export function setUserTransliteration(chatId: number, show: boolean): void {
  const now = Date.now();
  if (userSessions.size >= PRUNE_THRESHOLD) {
    pruneExpiredSessions(now);
  }
  const existing = getActiveSession(chatId);
  userSessions.set(chatId, {
    chapter: existing?.chapter ?? 1,
    showTransliteration: show,
    updatedAt: now,
  });
}

export function getUserTransliteration(chatId: number): boolean {
  return getActiveSession(chatId)?.showTransliteration ?? false;
}

export function clearUserSession(chatId: number): void {
  userSessions.delete(chatId);
}
