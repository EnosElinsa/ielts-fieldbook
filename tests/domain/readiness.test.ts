import { describe, expect, test } from 'vitest';
import { rawScoreToBand, roundOverallBand, weightedWritingBand } from '../../src/domain/exam/scoring';
import { computeIeltsReadiness } from '../../src/domain/readiness';
import { emptyState } from '../../src/domain/state';

describe('official IELTS raw score to band conversion', () => {
  test('listening lookup table matches official 0-40 bands for Academic and General Training', () => {
    const cases: [number, number][] = [
      [40, 9.0], [39, 9.0], [38, 8.5], [37, 8.5], [36, 8.0], [35, 8.0],
      [34, 7.5], [32, 7.5], [31, 7.0], [30, 7.0], [29, 6.5], [26, 6.5],
      [25, 6.0], [23, 6.0], [22, 5.5], [18, 5.5], [17, 5.0], [16, 5.0],
      [15, 4.5], [13, 4.5], [12, 4.0], [11, 4.0], [10, 3.5], [8, 3.5],
      [7, 3.0], [6, 3.0], [5, 2.5], [4, 2.5], [3, 2.0], [2, 2.0], [1, 1.0], [0, 0],
    ];
    for (const [raw, expected] of cases) {
      expect(rawScoreToBand(raw, 'listening', 'academic')).toEqual({ band: expected, scaledRaw: raw, estimated: false });
      expect(rawScoreToBand(raw, 'listening', 'general-training')).toEqual({ band: expected, scaledRaw: raw, estimated: false });
    }
  });

  test('Academic Reading vs General Training Reading lookup tables apply distinct official cutoffs', () => {
    const academicCases: [number, number][] = [
      [40, 9.0], [39, 9.0], [37, 8.5], [35, 8.0], [33, 7.5], [30, 7.0],
      [27, 6.5], [23, 6.0], [19, 5.5], [15, 5.0], [13, 4.5], [10, 4.0],
      [8, 3.5], [6, 3.0], [4, 2.5], [2, 2.0], [1, 1.0], [0, 0],
    ];
    for (const [raw, expected] of academicCases) {
      expect(rawScoreToBand(raw, 'reading', 'academic')).toEqual({ band: expected, scaledRaw: raw, estimated: false });
    }

    const gtCases: [number, number][] = [
      [40, 9.0], [39, 8.5], [37, 8.0], [36, 7.5], [34, 7.0], [32, 6.5],
      [30, 6.0], [27, 5.5], [23, 5.0], [19, 4.5], [15, 4.0], [12, 3.5],
      [9, 3.0], [6, 2.5], [4, 2.0], [2, 1.5], [1, 1.0], [0, 0],
    ];
    for (const [raw, expected] of gtCases) {
      expect(rawScoreToBand(raw, 'reading', 'general-training')).toEqual({ band: expected, scaledRaw: raw, estimated: false });
    }
  });

  test('partial question sets scale proportionally to 40 and flag estimated: true', () => {
    // 10/13 -> round((10/13)*40) = 31 -> Academic Reading Band 7.0 (estimated)
    expect(rawScoreToBand(10, 'reading', 'academic', 13)).toEqual({ band: 7.0, scaledRaw: 31, estimated: true });
    // 8/10 -> 32 -> Listening Band 7.5 (estimated)
    expect(rawScoreToBand(8, 'listening', 'academic', 10)).toEqual({ band: 7.5, scaledRaw: 32, estimated: true });
  });
});

describe('official IELTS overall rounding and Writing weighting', () => {
  test('roundOverallBand rounds .25 up to .5, .75 up to next whole band, and .125/.625 down', () => {
    expect(roundOverallBand([])).toBeNull();
    // (6.5 + 6.5 + 6.0 + 6.0) / 4 = 6.25 -> 6.5
    expect(roundOverallBand([6.5, 6.5, 6.0, 6.0])).toBe(6.5);
    // (7.0 + 7.0 + 6.5 + 6.5) / 4 = 6.75 -> 7.0
    expect(roundOverallBand([7.0, 7.0, 6.5, 6.5])).toBe(7.0);
    // (6.5 + 6.0 + 6.0 + 6.0) / 4 = 6.125 -> 6.0
    expect(roundOverallBand([6.5, 6.0, 6.0, 6.0])).toBe(6.0);
    // (7.0 + 6.5 + 6.5 + 6.5) / 4 = 6.625 -> 6.5
    expect(roundOverallBand([7.0, 6.5, 6.5, 6.5])).toBe(6.5);
  });

  test('weightedWritingBand computes 1/3 Task 1 + 2/3 Task 2 and handles single-task fallback', () => {
    // 6.0 * 1/3 + 7.5 * 2/3 = 2.0 + 5.0 = 7.0
    expect(weightedWritingBand(6.0, 7.5)).toEqual({ band: 7.0, estimated: false });
    // 6.0 * 1/3 + 7.0 * 2/3 = 6.6667 -> 6.5
    expect(weightedWritingBand(6.0, 7.0)).toEqual({ band: 6.5, estimated: false });
    // Single task falls back with estimated: true
    expect(weightedWritingBand(null, 7.0)).toEqual({ band: 7.0, estimated: true });
    expect(weightedWritingBand(6.5, null)).toEqual({ band: 6.5, estimated: true });
    expect(weightedWritingBand(null, null)).toEqual({ band: null, estimated: false });
  });
});

describe('computeIeltsReadiness', () => {
  test('aggregates 4 skills, prefers unassisted receptive attempts, and computes target gap + countdown', () => {
    const state = emptyState() as Record<string, unknown> & { settings: ReturnType<typeof emptyState>['settings'] };
    state.settings = { ...state.settings, examTrack: 'general-training', targetBand: '7.5', examDate: '2026-10-24' };
    state.examAttempts = [
      { id: 'l-assisted', skill: 'listening', mode: 'practice', status: 'completed', answerRevealed: true, score: 40, total: 40, completedAt: '2026-10-15T10:00:00Z' },
      { id: 'l-unassisted', skill: 'listening', mode: 'mock', status: 'completed', score: 30, total: 40, completedAt: '2026-10-14T10:00:00Z' },
      { id: 'r-unassisted', skill: 'reading', mode: 'mock', status: 'completed', score: 34, total: 40, completedAt: '2026-10-14T11:00:00Z' },
    ];
    state.sessions = [
      { id: 'w-t1', skill: 'writing', practiceMode: 'full', type: '1', date: '2026-10-10T10:00:00Z' },
      { id: 'w-t2', skill: 'writing', practiceMode: 'full', type: '2', date: '2026-10-11T10:00:00Z' },
      { id: 'sp-1', skill: 'speaking', part: '2', date: '2026-10-12T10:00:00Z' },
    ];
    state.assessments = [
      { id: 'a-t1', sessionId: 'w-t1', skill: 'writing', date: '2026-10-10T12:00:00Z', overall: '6.0' },
      { id: 'a-t2', sessionId: 'w-t2', skill: 'writing', date: '2026-10-11T12:00:00Z', overall: '7.5' },
      { id: 'a-sp', sessionId: 'sp-1', skill: 'speaking', date: '2026-10-12T12:00:00Z', overall: '6.5' },
    ];

    const readiness = computeIeltsReadiness(state, new Date('2026-10-14T08:00:00Z'));
    expect(readiness.track).toBe('general-training');
    expect(readiness.skills.listening.band).toBe(7.0); // unassisted 30/40, not assisted 40/40
    expect(readiness.skills.listening.estimated).toBe(false);
    expect(readiness.skills.reading.band).toBe(7.0); // GT Reading 34/40 -> 7.0
    expect(readiness.skills.writing.band).toBe(7.0); // 1/3*6.0 + 2/3*7.5 = 7.0
    expect(readiness.skills.speaking.band).toBe(6.5);
    // (7.0 + 7.0 + 7.0 + 6.5) / 4 = 6.875 -> 7.0
    expect(readiness.overallBand).toBe(7.0);
    expect(readiness.targetBand).toBe(7.5);
    expect(readiness.gap).toBe(-0.5);
    expect(readiness.daysUntilExam).toBe(10);
  });

  test('falls back to answer-supported receptive attempts flagged estimated: true when no unassisted attempts exist', () => {
    const state = emptyState() as Record<string, unknown>;
    state.examAttempts = [
      { id: 'r-assisted', skill: 'reading', mode: 'practice', status: 'completed', answerRevealed: true, score: 35, total: 40, completedAt: '2026-10-14T10:00:00Z' },
    ];
    const readiness = computeIeltsReadiness(state, new Date('2026-10-14T08:00:00Z'));
    expect(readiness.skills.reading.band).toBe(8.0);
    expect(readiness.skills.reading.estimated).toBe(true);
    expect(readiness.overallBand).toBe(8.0);
  });

  test('exhaustive 0..40 raw-to-band tables and exact rational 0.25/0.75/0.125/0.625 rounding', () => {
    const lTable = [[39, 9], [37, 8.5], [35, 8], [32, 7.5], [30, 7], [26, 6.5], [23, 6], [18, 5.5], [16, 5], [13, 4.5], [11, 4], [8, 3.5], [6, 3], [4, 2.5], [2, 2], [1, 1], [0, 0]];
    const arTable = [[39, 9], [37, 8.5], [35, 8], [33, 7.5], [30, 7], [27, 6.5], [23, 6], [19, 5.5], [15, 5], [13, 4.5], [10, 4], [8, 3.5], [6, 3], [4, 2.5], [2, 2], [1, 1], [0, 0]];
    const gtTable = [[40, 9], [39, 8.5], [37, 8], [36, 7.5], [34, 7], [32, 6.5], [30, 6], [27, 5.5], [23, 5], [19, 4.5], [15, 4], [12, 3.5], [9, 3], [6, 2.5], [4, 2], [2, 1.5], [1, 1], [0, 0]];
    const lookup = (table: number[][], raw: number) => table.find(([min]) => raw >= min)![1];

    for (let raw = 0; raw <= 40; raw += 1) {
      expect(rawScoreToBand(raw, 'listening', 'academic').band).toBe(lookup(lTable, raw));
      expect(rawScoreToBand(raw, 'listening', 'general-training').band).toBe(lookup(lTable, raw));
      expect(rawScoreToBand(raw, 'reading', 'academic').band).toBe(lookup(arTable, raw));
      expect(rawScoreToBand(raw, 'reading', 'general-training').band).toBe(lookup(gtTable, raw));
    }

    expect(roundOverallBand([6.0, 6.5, 6.0, 6.5])).toBe(6.5);
    expect(roundOverallBand([6.5, 7.0, 7.0, 7.0])).toBe(7.0);
    expect(roundOverallBand([6.0, 6.0, 6.0, 6.5])).toBe(6.0);
    expect(roundOverallBand([6.5, 6.5, 6.5, 7.0])).toBe(6.5);
  });
});

test('writing readiness excludes focused, unknown and unbound reports', () => {
  const state = { sessions: [{ id: 'a', skill: 'writing', type: '1', practiceMode: 'overview' },
    { id: 'b', type: '2', skill: 'writing' }],
    assessments: ['a', 'b', 'absent'].map(sessionId => ({ sessionId, skill: 'writing', overall: '8', task: 'Task 1' })) };
  expect(computeIeltsReadiness(state).skills.writing.band).toBeNull();
});
