import { renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createVocabularySession, updateVocabularySessionAnswer } from '../../domain/vocabulary/session';
import type { ReviewCard } from '../../domain/vocabulary/types';
import { vocabularySessionDrafts } from '../../storage/vocabularySessionDrafts';
import { useVocabularyLocalDrafts } from './useVocabularyLocalDrafts';

const card = { id: 'entry:sense:dictation', entryId: 'entry', senseId: 'sense',
  mode: 'dictation', entry: { term: 'answer' } } as ReviewCard;

beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
afterEach(() => { vi.unstubAllGlobals(); });

test('queued answers persist in order after the practice window closes', async () => {
  const view = renderHook(() => useVocabularyLocalDrafts('first'));
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  const draft = createVocabularySession([card], 'dictation', {});
  const { save } = view.result.current;
  const initial = save(draft);
  const last = save(updateVocabularySessionAnswer(draft, card.id, 'final answer'));
  view.unmount();
  // Emulate jsdom teardown while the IndexedDB transactions are still pending.
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')!;
  Reflect.deleteProperty(globalThis, 'window');
  try {
    await expect(Promise.allSettled([initial, last])).resolves.toEqual([
      { status: 'fulfilled', value: true }, { status: 'fulfilled', value: true },
    ]);
  } finally {
    Object.defineProperty(globalThis, 'window', descriptor);
  }
  const [saved] = await vocabularySessionDrafts.list('first');
  expect(saved.revision).toBe(2);
  expect(saved.session.answers[card.id].response).toBe('final answer');
  expect(await vocabularySessionDrafts.list('second')).toEqual([]);
});

test('a queued write cannot be sent after switching accounts', async () => {
  const view = renderHook(owner => useVocabularyLocalDrafts(owner), { initialProps: 'first' });
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  const pending = view.result.current.save(createVocabularySession([card], 'dictation', {}));
  view.rerender('second');
  await expect(pending).resolves.toBe(false);
  await waitFor(() => expect(view.result.current.ready).toBe(true));
  expect(view.result.current.drafts).toEqual([]);
  expect(await vocabularySessionDrafts.list('first')).toEqual([]);
  expect(await vocabularySessionDrafts.list('second')).toEqual([]);
  view.unmount();
});
