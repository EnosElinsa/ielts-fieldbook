import { describe, expect, it } from 'vitest';
import { applyIntensiveStage, calculateDictationResult, createIntensiveSession, lcsDiff, nextIntensiveReview, sentenceProgress, setIntensiveSilentShadowing } from './intensive';

const now = '2026-10-11T04:00:00.000Z';
describe('intensive listening learning loop', () => {
  it('starts blind and does not treat empty dictation as correct', () => {
    const session = createIntensiveSession('part-1', 'sentence-1', now);
    expect(session).toMatchObject({ stage: 0, revealed: false, replayCount: 0, dictationResult: 'pending' });
    expect(calculateDictationResult('', 'The train leaves at nine.')).toBe('pending');
    expect(calculateDictationResult('The train leaves at nine', 'The train leaves at nine.')).toBe('correct');
    expect(calculateDictationResult('the train at nine', 'The train leaves at nine.')).toBe('partial');
    expect(calculateDictationResult('different words', 'The train leaves at nine.')).toBe('wrong');
  });
  it('highlights missing and inserted words without shifting matching words', () => {
    expect(lcsDiff('The train leaves nine', 'The train leaves at nine.')).toEqual([
      { text: 'The', kind: 'same' }, { text: 'train', kind: 'same' }, { text: 'leaves', kind: 'same' },
      { text: 'at', kind: 'missing' }, { text: 'nine.', kind: 'same' },
    ]);
    expect(lcsDiff('very fast train', 'fast train')).toEqual([
      { text: 'very', kind: 'extra' }, { text: 'fast', kind: 'same' }, { text: 'train', kind: 'same' },
    ]);
  });
  it('handles empty transcripts, punctuation normalization, equal scores, and consistent tie-breaking in lcsDiff', () => {
    expect(lcsDiff('', 'word')).toEqual([{ text: 'word', kind: 'missing' }]);
    expect(lcsDiff('word', '')).toEqual([{ text: 'word', kind: 'extra' }]);
    expect(lcsDiff('', '')).toEqual([]);
    // Equal-length LCS candidates ('a' vs 'b'): strict > tie-break emits expected 'b' as missing before matching 'a'
    expect(lcsDiff('a b', 'b a')).toEqual([
      { text: 'b', kind: 'missing' },
      { text: 'a', kind: 'same' },
      { text: 'b', kind: 'extra' },
    ]);
    // Equal zero-match scores emit expected missing tokens before actual extra tokens
    expect(lcsDiff('x y', 'p q')).toEqual([
      { text: 'p', kind: 'missing' },
      { text: 'q', kind: 'missing' },
      { text: 'x', kind: 'extra' },
      { text: 'y', kind: 'extra' },
    ]);
    expect(lcsDiff('hello, world!', 'Hello world')).toEqual([
      { text: 'Hello', kind: 'same' },
      { text: 'world', kind: 'same' },
    ]);
  });
  it('requires the completed learning steps before scheduling a sentence', () => {
    let session = createIntensiveSession('part-1', 'sentence-1', now);
    expect(applyIntensiveStage(session, 'complete', now)).toEqual(session);
    session = applyIntensiveStage(session, 'listened', now);
    session = { ...session, transcriptInput: 'The train', dictationResult: 'wrong' };
    session = applyIntensiveStage(session, 'reveal', now);
    session = { ...session, shadowingAudioId: 'recording-1', selfRating: 4 };
    session = applyIntensiveStage(session, 'shadowed', now);
    session = applyIntensiveStage(session, 'blind-replayed', now);
    session = applyIntensiveStage(session, 'complete', now);
    expect(session.stage).toBe(6);
    expect(session.completedAt).toBe(now);
    expect(session.nextReviewAt).toBe('2026-10-12T04:00:00.000Z');
    expect(sentenceProgress(session)).toBe(100);
  });
  it('schedules weaker sentences sooner via FSRS and uses UTC-safe timestamps', () => {
    const nowMs = Date.parse(now);
    const wrongStrong = Date.parse(nextIntensiveReview('wrong', 5, now));
    const partialGood = Date.parse(nextIntensiveReview('partial', 4, now));
    const correctEasy = Date.parse(nextIntensiveReview('correct', 5, now));
    const correctAgain = Date.parse(nextIntensiveReview('correct', 1, now));
    expect(wrongStrong).toBeGreaterThanOrEqual(nowMs);
    expect(correctAgain).toBeGreaterThanOrEqual(nowMs);
    expect(wrongStrong).toBeLessThan(correctEasy);
    expect(partialGood).toBeLessThan(correctEasy);
    expect(correctAgain).toBeLessThan(correctEasy);
    expect(nextIntensiveReview('correct', 5, now)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
  it('allows silent shadowing opt-in to complete Stage 3 and Stage 6 without a microphone recording', () => {
    let session = createIntensiveSession('part-1', 'sentence-1', now);
    session = applyIntensiveStage(session, 'listened', now);
    session = { ...session, transcriptInput: 'The train leaves at nine.', dictationResult: 'partial' };
    session = applyIntensiveStage(session, 'reveal', now);
    session = setIntensiveSilentShadowing(session, true, now);
    expect(session.silentShadowing).toBe(true);
    session = applyIntensiveStage(session, 'shadowed', now);
    expect(session.stage).toBe(3);
    session = applyIntensiveStage({ ...session, selfRating: 4 }, 'blind-replayed', now);
    session = applyIntensiveStage(session, 'complete', now);
    expect(session.stage).toBe(6);
    expect(session.completedAt).toBe(now);
    expect(session.fsrsCard).toBeDefined();
    expect(Date.parse(session.nextReviewAt || '')).toBeGreaterThan(Date.parse(now));
  });
  it('starts delayed review with fresh recall, dictation and shadowing', () => {
    const prior = { ...createIntensiveSession('part-1', 'sentence-1', now), stage: 6, gist: 'Train times', transcriptInput: 'The train leaves at nine', shadowingAudioId: 'old-recording', selfRating: 5 as const, dictationResult: 'correct' as const, completedAt: now, nextReviewAt: '2026-10-18T04:00:00.000Z', blindReplayDone: true };
    const reviewing = applyIntensiveStage(prior, 'review', now);
    expect(reviewing).toMatchObject({ stage: 0, gist: '', transcriptInput: '', dictationResult: 'pending', blindReplayDone: false });
    expect(reviewing.shadowingAudioId).toBeUndefined();
    expect(reviewing.selfRating).toBeUndefined();
    expect(reviewing.completedAt).toBeUndefined();
    expect(reviewing.nextReviewAt).toBe(prior.nextReviewAt);
    expect(reviewing.reviewHistory?.[0]).toMatchObject({ transcriptInput: prior.transcriptInput, shadowingAudioId: 'old-recording', completedAt: now });
  });
});
