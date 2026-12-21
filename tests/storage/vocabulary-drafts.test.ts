import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createVocabularySession, updateVocabularySessionAnswer, type VocabularyPracticeSession } from '../../src/domain/vocabulary/session';
import { readVocabularyDraft, writeVocabularyDraft, clearVocabularyDraft, ensureVocabularyPronunciationRegistry, verifyVocabularyDraftPronunciations } from '../../src/storage/vocabularyDrafts';
import type { ReviewCard } from '../../src/domain/vocabulary/types';

const card = { id: 'entry:sense:dictation', entryId: 'entry', senseId: 'sense', mode: 'dictation', entry: { term: 'secret answer' } } as ReviewCard;
beforeEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('vocabulary draft recovery', () => {
  test('recovers exact Part source filters without replacing them with broader skill filters', () => {
    const session = createVocabularySession([card], 'dictation', {}, { sourceType: 'reading', sourceId: 'part-one', dueOnly: false });
    expect(writeVocabularyDraft('alice', session)).toBe(true);
    expect(readVocabularyDraft('alice')?.filter).toEqual({ sourceType: 'reading', sourceId: 'part-one', dueOnly: false });
  });
  test('rejects a batch draft whose saved cards differ from its fixed selection', () => {
    const session = createVocabularySession([card], 'dictation', {});
    const selection = {kind:'learning-batch' as const,bookId:'book',unitId:'group',batchIndex:0,batchSize:10,cards:[{entryId:'another',senseId:'sense'}]};
    expect(writeVocabularyDraft('alice',{...session,selection})).toBe(false);
    expect(readVocabularyDraft('alice')).toBeNull();
  });
  test('roundtrips all 235 whole-unit references and flags without exposing entry content', () => {
    const cards = Array.from({ length: 235 }, (_, index) => ({ ...card, id: `word-${index}:sense:dictation`, entryId: `word-${index}` }));
    const session = createVocabularySession(cards, 'dictation', { sessionSize: 20 }, {}, { kind: 'unit', bookId: 'ielts-listening-vocabulary', unitId: 'ielts-listening-vocabulary-chapter-03-group-12' });
    session.answers[cards[234].id] = { response: 'last answer', answeredAt: session.startedAt, durationMs: 3, flagged: true };
    session.index = 234;
    expect(writeVocabularyDraft('alice', session)).toBe(true);
    expect(readVocabularyDraft('alice')?.cardIds).toHaveLength(235);
    expect(readVocabularyDraft('alice')?.selection).toEqual({ kind: 'unit', bookId: 'ielts-listening-vocabulary', unitId: 'ielts-listening-vocabulary-chapter-03-group-12' });
    expect(readVocabularyDraft('alice')?.answers[cards[234].id].flagged).toBe(true);
    expect(localStorage.getItem(localStorage.key(0)!)).not.toContain('secret answer');
  });

  test('accepts legacy drafts and rejects malformed selection identities', () => {
    const session = createVocabularySession([card], 'dictation', {});
    expect(writeVocabularyDraft('alice', session)).toBe(true);
    expect(readVocabularyDraft('alice')?.selection).toBeUndefined();
    expect(writeVocabularyDraft('alice', { ...session, selection: { kind: 'unit', bookId: 'book', unitId: '' } })).toBe(false);
    expect(writeVocabularyDraft('alice', { ...session, selection: { kind: 'unexpected' } } as unknown as VocabularyPracticeSession)).toBe(false);
  });
  test('keeps answers by owner and clears only the requested account', () => {
    const session = updateVocabularySessionAnswer(createVocabularySession([card], 'dictation', {}), card.id, 'unfinished answer');
    expect(writeVocabularyDraft('alice', session)).toBe(true);
    expect(readVocabularyDraft('alice')?.answers[card.id].response).toBe('unfinished answer');
    expect(readVocabularyDraft('bob')).toBeNull();
    expect(writeVocabularyDraft(null, session)).toBe(false);
    expect(readVocabularyDraft(null)).toBeNull();
    clearVocabularyDraft('bob');
    expect(readVocabularyDraft('alice')).not.toBeNull();
    clearVocabularyDraft('alice');
    expect(readVocabularyDraft('alice')).toBeNull();
  });

  test('persists identifiers and answers without hidden card content', () => {
    const session = createVocabularySession([card], 'dictation', {});
    writeVocabularyDraft('alice', { ...session, cards: [card], expectedAnswer: 'secret answer' } as unknown as VocabularyPracticeSession);
    expect(localStorage.getItem(localStorage.key(0)!)).not.toContain('secret answer');
    expect(readVocabularyDraft('alice')?.preferences.layout).toBe('list');
  });

  test('rejects corrupt, oversized or invalid identity snapshots', () => {
    const session = createVocabularySession([card], 'dictation', {});
    expect(writeVocabularyDraft('alice', { ...session, answers: { [card.id]: { response: 'x'.repeat(10001), answeredAt: session.startedAt, durationMs: 0 } } })).toBe(false);
    expect(writeVocabularyDraft('alice', { ...session, cardIds: Array.from({ length: 101 }, () => session.cardIds[0]) })).toBe(false);
    writeVocabularyDraft('alice', session);
    const key = localStorage.key(0)!;
    localStorage.setItem(key, '{');
    expect(readVocabularyDraft('alice')).toBeNull();
    localStorage.setItem(key, JSON.stringify({ version: 1, savedAt: session.startedAt, session: { ...session, cardIds: [{ ...session.cardIds[0], entryId: '' }] } }));
    expect(readVocabularyDraft('alice')).toBeNull();
  });

  test('returns a safe failure when local storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(writeVocabularyDraft('alice', createVocabularySession([card], 'dictation', {}))).toBe(false);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readVocabularyDraft('alice')).toBeNull();
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => clearVocabularyDraft('alice')).not.toThrow();
  });

  test('preserves safe review flags while rejecting foreign answer keys and submitted drafts', () => {
    const session = createVocabularySession([card], 'dictation', {});
    const edited = updateVocabularySessionAnswer(session, card.id, 'draft');
    edited.answers[card.id] = { ...edited.answers[card.id], flagged: true, checked: true, revealed: false };
    expect(writeVocabularyDraft('alice', edited)).toBe(true);
    expect(readVocabularyDraft('alice')?.answers[card.id]).toMatchObject({ flagged: true, checked: true, revealed: false });
    expect(writeVocabularyDraft('alice', { ...edited, status: 'submitted' })).toBe(false);
    expect(writeVocabularyDraft('alice', { ...edited, answers: { foreign: edited.answers[card.id] } })).toBe(false);
  });

  test('validates frozenPronunciation shape synchronously without eager sensePronunciations bundle and rejects made-up bindings once registry is verified', async () => {
    const source = readFileSync('src/storage/vocabularyDrafts.ts', 'utf8');
    expect(source).not.toMatch(/from\s+['"][^'"]*sensePronunciation/);
    expect(source).not.toMatch(/from\s+['"][^'"]*sensePronunciations\.json/);
    const snapshotCard = {
      id: 'entry:sense:dictation',
      entryId: 'entry',
      senseId: 'sense',
      mode: 'dictation' as const,
      dimension: 'spelling' as const,
      dueAt: '2026-10-13T00:00:00Z',
      sources: [],
      entry: {
        id: 'entry',
        term: 'secret answer',
        senses: [{ id: 'sense', pos: 'noun', definition: 'concealed reply', example: 'Keep a secret.' }],
        sources: [],
        tags: [],
      },
    } as unknown as ReviewCard;
    const base = createVocabularySession([snapshotCard], 'dictation', {});

    vi.resetModules();
    const freshDrafts = await import('../../src/storage/vocabularyDrafts');
    const syncShapeOnly = { ...base, cardSnapshots: [{ ...base.cardSnapshots![0], pronunciation: { version: 1 as const, bindingId: 'unverified-sync-binding' } }] };
    expect(freshDrafts.writeVocabularyDraft('alice', syncShapeOnly)).toBe(true);
    const malformedFresh = { ...base, cardSnapshots: [{ ...base.cardSnapshots![0], pronunciation: { version: 1, bindingId: 'made-up', url: 'javascript:alert(1)' } as unknown as ReviewCard['pronunciation'] }] };
    expect(freshDrafts.writeVocabularyDraft('alice', malformedFresh)).toBe(false);
    expect(await freshDrafts.verifyVocabularyDraftPronunciations(syncShapeOnly)).toBe(false);
    await freshDrafts.ensureVocabularyPronunciationRegistry();
    expect(freshDrafts.writeVocabularyDraft('alice', syncShapeOnly)).toBe(false);

    const legacy = { ...base, cardSnapshots: [{ ...base.cardSnapshots![0], pronunciation: 'legacy' as const }] };
    expect(writeVocabularyDraft('alice', legacy)).toBe(true);
    const missing = { ...base, cardSnapshots: [{ ...base.cardSnapshots![0], pronunciation: { version: 1 as const, bindingId: null } }] };
    expect(writeVocabularyDraft('alice', missing)).toBe(true);
    const malformed = { ...base, cardSnapshots: [{ ...base.cardSnapshots![0], pronunciation: { version: 1, bindingId: 'made-up', url: 'javascript:alert(1)' } as unknown as ReviewCard['pronunciation'] }] };
    expect(writeVocabularyDraft('alice', malformed)).toBe(false);
    const madeUp = { ...base, cardSnapshots: [{ ...base.cardSnapshots![0], pronunciation: { version: 1 as const, bindingId: 'made-up' } }] };
    expect(await verifyVocabularyDraftPronunciations(madeUp)).toBe(false);
    await ensureVocabularyPronunciationRegistry();
    expect(writeVocabularyDraft('alice', madeUp)).toBe(false);
  });
});
