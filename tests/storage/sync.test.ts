import { describe, expect, test } from 'vitest';
import { hydrateState } from '../../src/storage';
import { USER_LISTS, USER_TABLES, diffDrafts, diffList, profileStamp, rowsToDrafts, rowsToList } from '../../src/storage/sync';

describe('account hydrate', () => {
  test('starts empty and ignores an older browser copy', async () => {
    localStorage.setItem(
      'ielts-writing-fieldbook',
      JSON.stringify({ schemaVersion: 8, sessions: [{ id: 'local-1', essay: 'kept' }] }),
    );
    const state = await hydrateState();
    expect(state.sessions).toEqual([]);
  });
});

describe('row diff', () => {
  test('jsonb key order does not turn unchanged nested rows, drafts and settings into writes', () => {
    const previous = { id: 'state', cards: { recall: { due: '2026-10-14', reps: 2 } }, wrong: { active: false, modes: {} } };
    const next = { wrong: { modes: {}, active: false }, cards: { recall: { reps: 2, due: '2026-10-14' } }, id: 'state' };
    expect(diffList([previous], [next])).toEqual({ upserts: [], deletes: [] });
    expect(diffDrafts({ draft: previous }, { draft: next }).upserts).toEqual([]);
    expect(profileStamp({ settings: previous })).toBe(profileStamp({ settings: next }));
    expect(diffList([previous], [{ ...next, cards: { recall: { reps: 3, due: '2026-10-14' } } }]).upserts).toHaveLength(1);
    expect(diffList([{ id: 'array', values: ['a', 'b'] }], [{ id: 'array', values: ['b', 'a'] }]).upserts).toHaveLength(1);
  });
  test('personal vocabulary collections map to owned tables and legacy lexicon is read only', () => {
    expect(USER_LISTS).not.toContain('lexicon');
    expect(USER_LISTS).toContain('vocabularyStates');
    expect(USER_TABLES.vocabularyStates).toBe('vocabulary_states');
    expect(USER_TABLES.wordbookProgress).toBe('wordbook_progress');
    expect(USER_LISTS).toContain('vocabularySessions');
    expect(USER_TABLES.vocabularySessions).toBe('vocabulary_sessions');
  });
  test('upserts changed rows and deletes missing ids', () => {
    const diff = diffList(
      [
        { id: 'keep', essay: 'same' },
        { id: 'edit', essay: 'old' },
        { id: 'gone', essay: 'x' },
      ],
      [
        { id: 'keep', essay: 'same' },
        { id: 'edit', essay: 'new' },
        { id: 'fresh', essay: 'y' },
      ],
    );
    expect(diff.deletes).toEqual(['gone']);
    expect(diff.upserts.map((row) => row.id).sort()).toEqual(['edit', 'fresh']);
  });

  test('draft keys are the row ids', () => {
    const diff = diffDrafts({ q1: { text: 'a' }, q2: { text: 'b' } }, { q1: { text: 'a' }, q3: { text: 'c' } });
    expect(diff.deletes).toEqual(['q2']);
    expect(diff.upserts).toEqual([{ id: 'q3', payload: { text: 'c' } }]);
  });

  test('profile stamp ignores question catalogs', () => {
    const left = profileStamp({ settings: { dailyMinutes: 30 }, activePlanId: null, reviewedAt: null });
    const right = profileStamp({ settings: { dailyMinutes: 45 }, activePlanId: null, reviewedAt: null });
    expect(left).not.toBe(right);
  });

  test('rows rebuild lists and drafts', () => {
    expect(rowsToList([{ payload: { id: 's1' } }, { payload: null }])).toEqual([{ id: 's1' }]);
    expect(rowsToDrafts([{ id: 'q1', payload: { text: 'hi' } }])).toEqual({ q1: { text: 'hi' } });
  });

  test('diffList skips serialization for unchanged object references and caches stable serializations', () => {
    let unchangedReads = 0;
    const unchanged: Record<string, unknown> = { id: 'row-unchanged' };
    Object.defineProperty(unchanged, 'nested', {
      enumerable: true,
      get() {
        unchangedReads += 1;
        return { value: 'untouched' };
      },
    });
    const filler = Array.from({ length: 200 }, (_, i) => ({ id: `filler-${i}`, index: i }));
    const editedBefore = { id: 'row-edited', b: 1, a: 2 };
    const editedAfterSameValue = { a: 2, id: 'row-edited', b: 1 };

    const previous = [unchanged, editedBefore, ...filler];
    const next = [unchanged, editedAfterSameValue, ...filler, { id: 'row-new', fresh: true }];

    const diff1 = diffList(previous, next);
    expect(unchangedReads).toBe(0);
    expect(diff1.deletes).toEqual([]);
    expect(diff1.upserts).toEqual([{ id: 'row-new', payload: { id: 'row-new', fresh: true } }]);

    // Subsequent diff with a new object reference for row-edited reuses cached serialization on previous
    let prevEditedReads = 0;
    const reorderedBefore: Record<string, unknown> = { id: 'reordered', x: 1 };
    Object.defineProperty(reorderedBefore, 'y', {
      enumerable: true,
      get() {
        prevEditedReads += 1;
        return 2;
      },
    });
    const reorderedAfter1 = { y: 2, id: 'reordered', x: 1 };
    const reorderedAfter2 = { x: 1, y: 2, id: 'reordered' };
    expect(diffList([reorderedBefore], [reorderedAfter1])).toEqual({ upserts: [], deletes: [] });
    expect(prevEditedReads).toBe(1);
    expect(diffList([reorderedBefore], [reorderedAfter2])).toEqual({ upserts: [], deletes: [] });
    expect(prevEditedReads).toBe(1);
  });
});
