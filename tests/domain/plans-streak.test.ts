import { expect, test } from 'vitest';
import { studyStreak } from '../../src/domain/plans';
import { emptyState } from '../../src/domain/state';

test('studyStreak computes streaks accurately over large review/activity histories', () => {
  const base = emptyState();
  base.settings.days = [1, 2, 3, 4, 5, 6, 7];
  base.studyActivityDates = ['2026-10-14T09:00:00Z'];
  base.vocabularyReviews = Array.from({ length: 5000 }, (_, i) => ({
    id: `vr-${i}`,
    entryId: `e-${i % 200}`,
    senseId: 's1',
    mode: 'definition' as const,
    result: 'success' as const,
    occurredAt: i % 2 === 0 ? '2026-10-13T10:00:00Z' : '2026-10-12T10:00:00Z',
    updatedAt: '2026-10-13T10:00:00Z',
  }));
  base.vocabularyActivities = Array.from({ length: 1000 }, (_, i) => ({
    id: `va-${i}`,
    entryId: `e-${i % 100}`,
    mode: 'audio' as const,
    occurredAt: '2026-10-11T10:00:00Z',
    updatedAt: '2026-10-11T10:00:00Z',
  }));
  base.intensiveSessions = [
    {
      id: 'is-1',
      sectionId: 'sec-1',
      sentenceId: 'sent-1',
      stage: 4,
      gist: '',
      transcriptInput: '',
      replayCount: 0,
      listened: true,
      revealed: false,
      dictationResult: 'partial',
      errorReasons: [],
      updatedAt: '2026-10-10T10:00:00Z',
      speed: 1,
      loop: false,
      listeningReviews: [{ reviewedAt: '2026-10-10T10:00:00Z', selfRating: 4, nextReviewAt: '2026-10-12T10:00:00Z' }],
    },
  ];

  expect(studyStreak(base, '2026-10-14T12:00:00Z')).toBe(5);
});
