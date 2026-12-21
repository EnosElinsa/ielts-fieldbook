import { expect, test } from 'vitest';
import { applyIntensiveStage, createIntensiveSession, lcsDiff, recordIntensiveListeningReview, setIntensiveReviewEnabled } from '../../src/domain/exam/intensive';
import { dueIntensive, normalizeExamStore } from '../../src/domain/exam/store';

const completed = { ...createIntensiveSession('part', 's1', '2026-11-01T00:00:00Z'), stage: 6, completedAt: '2026-11-01T00:00:00Z', nextReviewAt: '2026-11-05T00:00:00Z', gist: 'Train journey', transcriptInput: 'The train leaves at nine.', shadowingAudioId: 'old-recording', dictationResult: 'partial' as const, selfRating: 4 as const, blindReplayDone: true };
const review = { reviewedAt: '2026-11-08T20:00:00Z', selfRating: 5 as const };

test.each(['wrong', 'partial', 'correct'] as const)('only mistaken dictations default to review: %s', dictationResult => {
  const ready = { ...completed, listened: true, stage: 4, dictationResult, completedAt: undefined };
  const next = applyIntensiveStage(ready, 'complete', review.reviewedAt);
  expect(next.completedAt).toBe(review.reviewedAt);
  expect(Boolean(next.nextReviewAt)).toBe(dictationResult !== 'correct');
});

test('explicit sentence choices override accuracy and survive account reload', () => {
  const included = setIntensiveReviewEnabled({ ...completed, dictationResult: 'correct' }, true, review.reviewedAt);
  const excluded = setIntensiveReviewEnabled(completed, false, review.reviewedAt);
  const reloaded = normalizeExamStore(JSON.parse(JSON.stringify({ intensiveSessions: [included, excluded] }))).intensiveSessions;
  expect(reloaded[0]).toMatchObject({ reviewEnabled: true });
  expect(Date.parse(reloaded[0].nextReviewAt || '')).toBeGreaterThan(Date.parse(review.reviewedAt));
  expect(reloaded[1]).toMatchObject({ reviewEnabled: false, transcriptInput: completed.transcriptInput, shadowingAudioId: 'old-recording' });
  expect(reloaded[1].nextReviewAt).toBeUndefined();
  expect(dueIntensive(reloaded, '2026-12-01')).toEqual([reloaded[0]]);
});

test.each([['correct', true], ['wrong', false]] as const)('a choice made before completing %s dictation is respected', (dictationResult, reviewEnabled) => {
  const ready = { ...completed, listened: true, stage: 4, dictationResult, reviewEnabled, completedAt: undefined };
  expect(Boolean(applyIntensiveStage(ready, 'complete', review.reviewedAt).nextReviewAt)).toBe(reviewEnabled);
});

test('invalid stored preference values fall back to accuracy rather than becoming opt-ins', () => {
  const reloaded = normalizeExamStore({ intensiveSessions: [{ ...completed, dictationResult: 'correct', reviewEnabled: 'true' }] }).intensiveSessions;
  expect(reloaded[0].reviewEnabled).toBeUndefined();
  expect(dueIntensive(reloaded, '2026-12-01')).toEqual([]);
});

test('legacy correct dates no longer create due work, while unknown legacy grades keep existing schedules', () => {
  const correct = { ...completed, id: 'correct', dictationResult: 'correct' as const };
  const unknown = { ...completed, id: 'unknown', dictationResult: 'pending' as const };
  expect(dueIntensive([correct, completed, { ...correct, id: 'opt-in', reviewEnabled: true }, { ...completed, id: 'opt-out', reviewEnabled: false }, unknown], '2026-12-01').map(row => row.id)).toEqual([completed.id, 'opt-in', 'unknown']);
});

test('ending review records recall without another date and retains original practice evidence', () => {
  const next = recordIntensiveListeningReview(completed, { ...review, reviewEnabled: false });
  expect(next).toMatchObject({ reviewEnabled: false, transcriptInput: completed.transcriptInput, shadowingAudioId: 'old-recording', listeningReviews: [{ ...review, reviewEnabled: false }] });
  expect(next.nextReviewAt).toBeUndefined();
  expect(normalizeExamStore(JSON.parse(JSON.stringify({ intensiveSessions: [next] }))).intensiveSessions[0].listeningReviews).toEqual(next.listeningReviews);
});

test('listening review keeps the full practice evidence and records independent recall and FSRS scheduling', () => {
  const next = recordIntensiveListeningReview(completed, review);
  expect(next).toMatchObject({ completedAt: completed.completedAt, stage: 6, transcriptInput: completed.transcriptInput, shadowingAudioId: completed.shadowingAudioId, selfRating: 4, dictationResult: 'partial' });
  expect(Date.parse(next.nextReviewAt || '')).toBeGreaterThan(Date.parse(review.reviewedAt));
  expect(next.fsrsCard?.reps).toBeGreaterThanOrEqual(1);
  expect(next.listeningReviews).toEqual([{ ...review, nextReviewAt: next.nextReviewAt }]);
  expect(completed).not.toHaveProperty('listeningReviews');
  expect(normalizeExamStore({ intensiveSessions: [next] }).intensiveSessions[0]).toEqual(next);
  expect(recordIntensiveListeningReview(next, review)).toEqual(next);
});

test('a weak listening recall returns sooner than a strong recall without overwriting the original dictation result', () => {
  const weak = recordIntensiveListeningReview(completed, { ...review, selfRating: 1 });
  const strong = recordIntensiveListeningReview(completed, { ...review, selfRating: 5 });
  expect(weak.dictationResult).toBe('partial');
  expect(Date.parse(weak.nextReviewAt || '')).toBeGreaterThanOrEqual(Date.parse(review.reviewedAt));
  expect(Date.parse(weak.nextReviewAt || '')).toBeLessThan(Date.parse(strong.nextReviewAt || ''));
  expect(recordIntensiveListeningReview(createIntensiveSession('part', 'new'), review)).not.toHaveProperty('listeningReviews');
});

test('an older completed record can receive a listening check without rewriting its practice stage', () => {
  const legacy = { ...completed, stage: 4 };
  const next = recordIntensiveListeningReview(legacy, review);
  expect(next).toMatchObject({ stage: 4, completedAt: legacy.completedAt, listeningReviews: [{ ...review, nextReviewAt: next.nextReviewAt }] });
  expect(Date.parse(next.nextReviewAt || '')).toBeGreaterThan(Date.parse(review.reviewedAt));
});

test('repeated strong reviews expand FSRS intervals, graduate mastered sentences, and exclude them from dueIntensive', () => {
  let current: ReturnType<typeof recordIntensiveListeningReview> = { ...completed, stage: 6, dictationResult: 'partial' };
  let timestamp = Date.parse('2026-11-08T20:00:00Z');
  const intervals: number[] = [];
  for (let cycle = 0; cycle < 6 && !current.graduated; cycle++) {
    const reviewedAt = new Date(timestamp).toISOString();
    current = recordIntensiveListeningReview(current, { reviewedAt, selfRating: 5 });
    if (current.nextReviewAt) {
      const intervalMs = Date.parse(current.nextReviewAt) - timestamp;
      intervals.push(intervalMs);
      timestamp = Date.parse(current.nextReviewAt) + 60_000;
    }
  }
  expect(intervals.length).toBeGreaterThanOrEqual(2);
  expect(intervals[intervals.length - 1]).toBeGreaterThan(intervals[0]);
  expect(current.graduated).toBe(true);
  expect(current.graduatedAt).toBeTruthy();
  expect(current.nextReviewAt).toBeUndefined();
  const reloaded = normalizeExamStore(JSON.parse(JSON.stringify({ intensiveSessions: [current] }))).intensiveSessions;
  expect(reloaded[0]).toMatchObject({ graduated: true, graduatedAt: current.graduatedAt });
  expect(reloaded[0].listeningReviews?.at(-1)).toMatchObject({ graduated: true });
  expect(dueIntensive(reloaded, '2099-01-01T00:00:00Z')).toEqual([]);
});

test('sentences starting with wrong dictation can graduate after sustained high-rated reviews and survive normalization', () => {
  let current: ReturnType<typeof recordIntensiveListeningReview> = { ...completed, stage: 6, dictationResult: 'wrong' };
  let timestamp = Date.parse('2026-11-08T20:00:00Z');
  for (let cycle = 0; cycle < 8 && !current.graduated; cycle++) {
    const reviewedAt = new Date(timestamp).toISOString();
    current = recordIntensiveListeningReview(current, { reviewedAt, selfRating: 5 });
    if (current.nextReviewAt) {
      timestamp = Date.parse(current.nextReviewAt) + 60_000;
    }
  }
  expect(current.graduated).toBe(true);
  expect(current.graduatedAt).toBeTruthy();
  expect(current.nextReviewAt).toBeUndefined();
  expect(current.listeningReviews?.at(-1)).toMatchObject({
    reviewedAt: current.graduatedAt,
    graduated: true,
  });

  const reloaded = normalizeExamStore(JSON.parse(JSON.stringify({ intensiveSessions: [current] }))).intensiveSessions;
  expect(reloaded[0].listeningReviews).toHaveLength(current.listeningReviews!.length);
  expect(reloaded[0].listeningReviews?.at(-1)).toMatchObject({ graduated: true });
  expect(dueIntensive(reloaded, '2099-01-01T00:00:00Z')).toEqual([]);
});

test('normalizeExamStore preserves legacy graduated reviews matching graduatedAt without nextReviewAt', () => {
  const legacyGraduated = {
    ...completed,
    graduated: true,
    graduatedAt: '2026-12-20T12:00:00Z',
    nextReviewAt: undefined,
    listeningReviews: [
      { reviewedAt: '2026-11-08T20:00:00Z', selfRating: 5, nextReviewAt: '2026-11-12T20:00:00Z' },
      { reviewedAt: '2026-12-20T12:00:00Z', selfRating: 5 },
    ],
  };
  const reloaded = normalizeExamStore(JSON.parse(JSON.stringify({ intensiveSessions: [legacyGraduated] }))).intensiveSessions;
  expect(reloaded[0].listeningReviews).toHaveLength(2);
  expect(reloaded[0].listeningReviews?.[1]).toEqual({ reviewedAt: '2026-12-20T12:00:00Z', selfRating: 5 });
});

test('malformed listening review history is filtered during account normalization', () => {
  const row = normalizeExamStore({ intensiveSessions: [{ ...completed, listeningReviews: [null, { reviewedAt: 'bad-date', selfRating: 5 }, { ...review, selfRating: 8 }, { ...review, nextReviewAt: '2026-11-15T20:00:00Z' }] }] }).intensiveSessions[0];
  expect(row.listeningReviews).toEqual([{ ...review, nextReviewAt: '2026-11-15T20:00:00Z' }]);
});

test('lcsDiff fast-paths identical transcripts and memoizes boundedly without corrupting callers', () => {
  const same = lcsDiff('The train leaves at nine.', 'The train leaves at nine.');
  expect(same).toEqual([
    { text: 'The', kind: 'same' },
    { text: 'train', kind: 'same' },
    { text: 'leaves', kind: 'same' },
    { text: 'at', kind: 'same' },
    { text: 'nine.', kind: 'same' },
  ]);

  const first = lcsDiff('The train leave at nine.', 'The train leaves at nine.');
  const second = lcsDiff('The train leave at nine.', 'The train leaves at nine.');
  expect(second).toEqual(first);
  first.push({ text: 'extra', kind: 'extra' });
  expect(lcsDiff('The train leave at nine.', 'The train leaves at nine.')).toHaveLength(6);

  // Exceed 128-entry cache bound and ensure earlier entries still compute accurately on eviction
  for (let i = 0; i < 140; i += 1) {
    const tokens = lcsDiff(`word ${i} alpha`, `word ${i} beta`);
    expect(tokens.some(t => t.kind === 'same' && t.text === 'word')).toBe(true);
  }
  expect(lcsDiff('The train leave at nine.', 'The train leaves at nine.')).toEqual(second);
});
