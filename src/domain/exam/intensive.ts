import { createEmptyCard, fsrs, Rating, type CardInput, type Grade } from 'ts-fsrs';
import { alignWordLcs, splitLcsWords } from './lcs';
import type { IntensiveListeningReview, IntensiveSession } from './types';

const intensiveScheduler = fsrs({
  request_retention: 0.9,
  maximum_interval: 180,
  enable_fuzz: false,
  learning_steps: ['1d'],
  relearning_steps: ['1d'],
});

export type DictationToken = { text: string; kind: 'same' | 'missing' | 'extra' };
const normalized = (word: string) => word.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}]/gu, '');
const MAX_LCS_DIFF_CACHE = 128;
const lcsDiffCache = new Map<string, DictationToken[]>();

/** A word-level LCS keeps omissions from shifting the rest of the transcript. */
export function lcsDiff(actual: string, expected: string): DictationToken[] {
  if (actual === expected) {
    return splitLcsWords(actual).map(text => ({ text, kind: 'same' }));
  }
  const key = `${actual}\0${expected}`;
  const cached = lcsDiffCache.get(key);
  if (cached) {
    lcsDiffCache.delete(key);
    lcsDiffCache.set(key, cached);
    return cached.slice();
  }
  const steps = alignWordLcs(splitLcsWords(actual), splitLcsWords(expected), normalized, 'right');
  const tokens: DictationToken[] = steps.map(step =>
    step.kind === 'match'
      ? { text: step.right, kind: 'same' }
      : step.kind === 'left'
        ? { text: step.left, kind: 'extra' }
        : { text: step.right, kind: 'missing' },
  );
  if (lcsDiffCache.size >= MAX_LCS_DIFF_CACHE) {
    const oldestKey = lcsDiffCache.keys().next().value;
    if (oldestKey !== undefined) lcsDiffCache.delete(oldestKey);
  }
  lcsDiffCache.set(key, tokens);
  return tokens.slice();
}

export function calculateDictationResult(actual: string, expected: string): IntensiveSession['dictationResult'] {
  if (!actual.trim() || !expected.trim()) return 'pending';
  const tokens = lcsDiff(actual, expected);
  const matches = tokens.filter(token => token.kind === 'same').length;
  if (tokens.every(token => token.kind === 'same')) return 'correct';
  return matches / Math.max(splitLcsWords(actual).length, splitLcsWords(expected).length) >= 0.5 ? 'partial' : 'wrong';
}

export function createIntensiveSession(sectionId: string, sentenceId: string, now = new Date().toISOString()): IntensiveSession {
  return { id: `intensive:${sectionId}:${sentenceId}`, sectionId, sentenceId, stage: 0, gist: '', transcriptInput: '', replayCount: 0, listened: false, revealed: false, dictationResult: 'pending', errorReasons: [], updatedAt: now, speed: 1, loop: false };
}

export function ratingToFsrsGrade(
  rating: number,
  dictationResult?: IntensiveSession['dictationResult'],
): Grade {
  const base: Grade = rating <= 2
    ? Rating.Again
    : rating === 3
      ? Rating.Hard
      : rating === 4
        ? Rating.Good
        : Rating.Easy;
  if (dictationResult === 'wrong' || dictationResult === 'pending') return Rating.Again;
  if (dictationResult === 'partial') return base === Rating.Again ? Rating.Again : Rating.Hard;
  return base;
}

function seedIntensiveFsrsCard(
  session: Pick<IntensiveSession, 'fsrsCard' | 'completedAt' | 'listeningReviews'> | undefined,
  now: string,
): CardInput {
  const existing = session?.fsrsCard;
  if (existing && typeof existing === 'object' && existing.due !== undefined && Number.isFinite(Number(existing.reps))) {
    return { ...existing };
  }
  const anchorStr = session?.completedAt && Number.isFinite(Date.parse(session.completedAt))
    ? session.completedAt
    : now;
  let card: CardInput = createEmptyCard(new Date(anchorStr));
  if (Array.isArray(session?.listeningReviews) && session.listeningReviews.length) {
    for (const review of session.listeningReviews) {
      if (!review || !Number.isFinite(Date.parse(review.reviewedAt)) || ![1, 2, 3, 4, 5].includes(review.selfRating)) continue;
      card = intensiveScheduler.next(card, new Date(review.reviewedAt), ratingToFsrsGrade(review.selfRating)).card;
    }
  }
  return card;
}

export function intensiveReviewDays(
  result: IntensiveSession['dictationResult'],
  rating: number,
  session?: Pick<IntensiveSession, 'fsrsCard' | 'completedAt' | 'listeningReviews'>,
): number {
  const now = new Date().toISOString();
  const baseCard = seedIntensiveFsrsCard(session, now);
  const grade = ratingToFsrsGrade(rating, result);
  const scheduled = intensiveScheduler.next(baseCard, new Date(now), grade).card;
  return Math.max(1, Math.round((scheduled.due.getTime() - Date.parse(now)) / 86_400_000));
}

export function nextIntensiveReview(
  result: IntensiveSession['dictationResult'],
  rating: number,
  now = new Date().toISOString(),
  session?: Pick<IntensiveSession, 'fsrsCard' | 'completedAt' | 'listeningReviews'>,
): string {
  const baseCard = seedIntensiveFsrsCard(session, now);
  const grade = ratingToFsrsGrade(rating, result);
  const scheduled = intensiveScheduler.next(baseCard, new Date(now), grade).card;
  return scheduled.due.toISOString();
}

/** Explicit choices win; older records without an accuracy grade keep their existing schedule. */
export function intensiveReviewEnabled(session: Pick<IntensiveSession, 'dictationResult' | 'reviewEnabled' | 'nextReviewAt'>): boolean {
  if (typeof session.reviewEnabled === 'boolean') return session.reviewEnabled;
  if (session.dictationResult === 'correct') return false;
  return session.dictationResult === 'wrong' || session.dictationResult === 'partial' || Boolean(session.nextReviewAt);
}

export function setIntensiveSilentShadowing(session: IntensiveSession, enabled: boolean, now = new Date().toISOString()): IntensiveSession {
  return { ...session, silentShadowing: enabled, updatedAt: now };
}

export function setIntensiveReviewEnabled(session: IntensiveSession, enabled: boolean, now = new Date().toISOString()): IntensiveSession {
  const last = session.listeningReviews?.at(-1);
  const nextReviewAt = enabled && session.completedAt
    ? (intensiveReviewEnabled(session) && session.nextReviewAt) || nextIntensiveReview(last ? 'correct' : session.dictationResult, last?.selfRating || session.selfRating || 1, now, session)
    : undefined;
  return {
    ...session,
    reviewEnabled: enabled,
    ...(enabled && session.graduated ? { graduated: false, graduatedAt: undefined } : {}),
    nextReviewAt,
    updatedAt: now,
  };
}

/** A listening check supplies new recall evidence, never another dictation or recording. */
export function recordIntensiveListeningReview(session: IntensiveSession, review: Omit<IntensiveListeningReview, 'nextReviewAt'>): IntensiveSession {
  if (!session.completedAt || !Number.isFinite(Date.parse(review.reviewedAt)) || ![1, 2, 3, 4, 5].includes(review.selfRating)) return session;
  const history = session.listeningReviews || [];
  if (history.some(row => Date.parse(row.reviewedAt) >= Date.parse(review.reviewedAt))) return session;
  const enabled = review.reviewEnabled ?? intensiveReviewEnabled(session);
  const baseCard = seedIntensiveFsrsCard(session, review.reviewedAt);
  const grade = ratingToFsrsGrade(review.selfRating);
  const scheduled = intensiveScheduler.next(baseCard, new Date(review.reviewedAt), grade).card;
  const fsrsCard = JSON.parse(JSON.stringify(scheduled)) as CardInput;
  const graduated = Boolean(
    enabled
    && scheduled.reps >= 4
    && scheduled.scheduled_days >= 21
    && review.selfRating >= 4
    && session.stage >= 3,
  );
  const nextReviewAt = enabled && !graduated ? scheduled.due.toISOString() : undefined;
  return {
    ...session,
    ...(review.reviewEnabled !== undefined ? { reviewEnabled: review.reviewEnabled } : {}),
    fsrsCard,
    ...(graduated ? { graduated: true, graduatedAt: review.reviewedAt } : session.graduated ? { graduated: false, graduatedAt: undefined } : {}),
    nextReviewAt,
    updatedAt: review.reviewedAt,
    listeningReviews: [...history, { ...review, ...(!enabled ? { reviewEnabled: false } : {}), ...(graduated ? { graduated: true } : {}), nextReviewAt }],
  };
}

export type IntensiveAction = 'listened' | 'reveal' | 'shadowed' | 'blind-replayed' | 'complete' | 'review';
export function applyIntensiveStage(session: IntensiveSession, action: IntensiveAction, now = new Date().toISOString()): IntensiveSession {
  if (action === 'review') {
    const { gist, transcriptInput, dictationResult, errorReasons, errorNote, shadowingAudioId, selfRating, completedAt, nextReviewAt } = session;
    const history = completedAt ? [...(session.reviewHistory || []), { gist, transcriptInput, dictationResult, errorReasons, ...(errorNote !== undefined ? { errorNote } : {}), shadowingAudioId, selfRating, completedAt, nextReviewAt }] : session.reviewHistory;
    return {
      ...session,
      stage: 0,
      gist: '',
      transcriptInput: '',
      dictationResult: 'pending',
      errorReasons: [],
      errorNote: '',
      shadowingAudioId: undefined,
      silentShadowing: undefined,
      selfRating: undefined,
      listened: false,
      revealed: false,
      blindReplayDone: false,
      completedAt: undefined,
      graduated: undefined,
      graduatedAt: undefined,
      reviewHistory: history,
      updatedAt: now,
    };
  }
  if (action === 'listened') return { ...session, listened: true, stage: Math.max(session.stage, 1), updatedAt: now };
  if (action === 'reveal' && session.listened && session.transcriptInput.trim()) return { ...session, revealed: true, stage: Math.max(session.stage, 2), updatedAt: now };
  if (action === 'shadowed' && session.revealed && (session.shadowingAudioId || session.silentShadowing)) return { ...session, stage: Math.max(session.stage, 3), updatedAt: now };
  if (action === 'blind-replayed' && session.stage >= 3) return { ...session, revealed: false, blindReplayDone: true, stage: Math.max(session.stage, 4), updatedAt: now };
  if (action === 'complete' && session.listened && session.stage >= 4 && (session.shadowingAudioId || session.silentShadowing) && session.blindReplayDone && session.selfRating && session.dictationResult !== 'pending') {
    const baseCard = seedIntensiveFsrsCard(session, now);
    const grade = ratingToFsrsGrade(session.selfRating, session.dictationResult);
    const scheduled = intensiveScheduler.next(baseCard, new Date(now), grade).card;
    const fsrsCard = JSON.parse(JSON.stringify(scheduled)) as CardInput;
    const nextReviewAt = intensiveReviewEnabled(session) ? scheduled.due.toISOString() : undefined;
    return {
      ...session,
      stage: 6,
      completedAt: now,
      fsrsCard,
      nextReviewAt,
      ...(session.graduated ? { graduated: false, graduatedAt: undefined } : {}),
      updatedAt: now,
    };
  }
  return session;
}

export function sentenceProgress(session: IntensiveSession | undefined): number {
  return session ? Math.round(Math.min(6, Math.max(0, session.stage)) / 6 * 100) : 0;
}
