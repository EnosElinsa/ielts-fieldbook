import { describe, expect, test } from 'vitest';
import { mergeBackup } from '../../src/domain/backup';
import { emptyState } from '../../src/domain/state';

describe('backup merge integrity', () => {
  test('merges vocabularySessions as an immutable deduplicated union without overwriting existing rows', () => {
    const current = {
      ...emptyState(),
      vocabularySessions: [
        { id: 'vs-1', mode: 'dictation', status: 'submitted', summary: { total: 5, correct: 4, incorrect: 1, pending: 0 }, results: [], updatedAt: '2026-10-01T00:00:00Z' },
      ],
    };
    const incoming = {
      ...emptyState(),
      vocabularySessions: [
        { id: 'vs-1', mode: 'dictation', status: 'submitted', summary: { total: 5, correct: 1, incorrect: 4, pending: 0 }, results: [], updatedAt: '2026-10-10T00:00:00Z' },
        { id: 'vs-2', mode: 'definition', status: 'submitted', summary: { total: 3, correct: 3, incorrect: 0, pending: 0 }, results: [], updatedAt: '2026-10-02T00:00:00Z' },
      ],
    };
    const merged = mergeBackup(current, incoming, { includeSettings: false });
    expect(merged.vocabularySessions.map((row: { id: string }) => row.id).sort()).toEqual(['vs-1', 'vs-2']);
    expect(merged.vocabularySessions.find((row: { id: string }) => row.id === 'vs-1')?.summary.correct).toBe(4);
  });

  test('deep-merges nested settings.planning (weights, week) and settings.vocabulary when includeSettings is true', () => {
    const current = {
      ...emptyState(),
      settings: {
        ...emptyState().settings,
        dailyMinutes: 45,
        planning: {
          ...emptyState().settings.planning,
          newWordsPerDay: 15,
          carryoverPercent: 40,
          weights: { writing: 4, speaking: 2, reading: 1, listening: 1 },
          week: { 1: { minutes: 60, focus: 'writing' }, 2: { minutes: 30, focus: 'speaking' } },
        },
        vocabulary: {
          ...emptyState().settings.vocabulary,
          accent: 'uk',
          learningBatchSize: 12,
        },
      },
    };
    const incoming = {
      settings: {
        planning: {
          newWordsPerDay: 20,
          weights: { reading: 3 },
          week: { 2: { minutes: 45 }, 3: { minutes: 0 } },
        },
        vocabulary: {
          speechRate: 1.2,
        },
      },
    };
    const merged = mergeBackup(current, incoming, { includeSettings: true });
    expect(merged.settings.dailyMinutes).toBe(45);
    expect(merged.settings.planning.newWordsPerDay).toBe(20);
    expect(merged.settings.planning.carryoverPercent).toBe(40);
    expect(merged.settings.planning.weights).toEqual({ writing: 4, speaking: 2, reading: 3, listening: 1 });
    expect(merged.settings.planning.week[1]).toEqual({ minutes: 60, focus: 'writing' });
    expect(merged.settings.planning.week[2]).toEqual({ minutes: 45, focus: 'balanced' });
    expect(merged.settings.planning.week[3]).toEqual({ minutes: 0, focus: 'balanced' });
    expect(merged.settings.vocabulary.accent).toBe('uk');
    expect(merged.settings.vocabulary.learningBatchSize).toBe(12);
    expect(merged.settings.vocabulary.speechRate).toBe(1.2);
  });
});
