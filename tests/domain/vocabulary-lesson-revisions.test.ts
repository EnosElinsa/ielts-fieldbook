import { afterEach, beforeEach, expect, test } from 'vitest';
import { isDeepStrictEqual } from 'node:util';
import { VOCABULARY_CATALOG } from '../../src/domain/vocabulary/catalog';
import { resolveVocabularyLearningContext as resolve } from '../../src/domain/vocabulary/context';
import { learningTask, vocabularyInflectedPattern } from '../../src/domain/vocabulary/content';
import { currentGroupLearningRef } from '../../src/domain/vocabulary/learningMeaningUpdate';
import { getVocabularyReviewQueue } from '../../src/domain/vocabulary';
import { buildVocabularySessionCommit, createVocabularySession } from '../../src/domain/vocabulary/session';
import { isVocabularyReadingNote } from '../../src/domain/vocabulary/readiness';
import { emptyState } from '../../src/domain/state';
import { vocabularyTeaching } from '../../src/domain/vocabulary/runtimeData';
import { cloneVocabularyCatalogData, getVocabularyCatalogEntryById, toVocabularyEntry } from '../helpers/vocabDataCache';

const original = { ...VOCABULARY_CATALOG };
const lessons = vocabularyTeaching.lessons!;
beforeEach(() => Object.assign(VOCABULARY_CATALOG, cloneVocabularyCatalogData()));
afterEach(() => {
  Object.assign(VOCABULARY_CATALOG, original);
  if (!('sourceVerifiedAt' in original)) delete (VOCABULARY_CATALOG as Record<string, unknown>).sourceVerifiedAt;
});

test('every revised public lesson resolves in its own scope, retains frozen IDs and honours saved edits', () => {
  const failures: string[] = [];
  const seen = new Set<string>();
  const examples = new Map<string, typeof lessons>();
  for (const row of lessons) {
    const key = JSON.stringify([row.entryId, row.sense.id]);
    examples.set(key, [...(examples.get(key) || []), row]);
  }
  expect(lessons.length).toBeGreaterThan(5000);
  for (const row of lessons) {
    const { bookId, unitId, entryId, sense, term } = row;
    const scope = { bookId, unitId };
    const key = JSON.stringify([bookId, unitId, entryId, sense.id]);
    const fail = (reason: string) => failures.push([term, unitId || 'default', reason].join(' / '));
    if (seen.has(key)) fail('duplicate');
    seen.add(key);
    const raw = toVocabularyEntry(getVocabularyCatalogEntryById(entryId)!);
    const initial = resolve(raw, scope);
    const first = initial.curriculum?.basis === 'multiple' && initial.sense?.id !== sense.id
      ? resolve(raw, { ...scope, senseId: sense.id }) : initial;
    if (!isDeepStrictEqual(first.sense, sense) || !first.contentReviewed || unitId && !first.curriculumCurrent) fail('public');
    if (first.entry.meaning !== sense.definition || first.entry.example !== sense.example ||
      first.entry.senses[0]?.id !== sense.id || first.context?.senseId !== sense.id) fail('summary');
    const explicit = { ...scope, senseId: sense.id };
    const reopened = resolve(first.entry, explicit);
    if (!isDeepStrictEqual(reopened.sense, sense)) fail('reopened');
    if (unitId) {
      for (const other of examples.get(JSON.stringify([entryId, sense.id])) || []) {
        if (other === row) continue;
        const fromElsewhere = { ...raw, senses: [other.sense] };
        const inGroup = resolve(fromElsewhere, explicit);
        if (!inGroup.curriculumCurrent || !isDeepStrictEqual(inGroup.sense, sense)) fail('shared ID across lessons');
      }
    }
    const saved = { ...raw, senses: [{ ...sense, example: '' }] };
    const cleared = resolve(saved, explicit);
    if (resolve(saved, scope).sense?.example !== '') fail('automatic clear');
    if (cleared.sense?.example !== '' || cleared.entry.example !== '') fail('clear');
    const personal = resolve({ ...raw, senses: [{ ...sense, source: 'Personal note', definition: 'My own definition.' }] }, scope);
    if (personal.sense?.definition !== 'My own definition.') fail('personal');
    const changed = resolve({ ...raw, senses: [{ ...sense, usage: 'My own note.' }] }, explicit);
    if (changed.sense?.usage !== 'My own note.') fail('note');
    const old = row.previousSenses[0];
    if (old.id !== sense.id && bookId && unitId) {
      const earlier = resolve(first.entry, { ...scope, senseId: old.id });
      if (!isDeepStrictEqual(earlier.sense, old) || earlier.curriculumCurrent) fail('frozen');
      const ref = { entryId, senseId: old.id };
      if (currentGroupLearningRef({}, { bookId, unitId }, ref).senseId !== sense.id) fail('preview');
      const edited = { ...raw, senses: [{ ...old, example: 'An example from my class.' }] };
      if (currentGroupLearningRef({ vocabulary: [edited] }, { bookId, unitId }, ref).senseId !== old.id) fail('edited preview');
    }
    if (row.readingNote && !isVocabularyReadingNote(entryId, structuredClone(first.sense!))) fail('cloned note');
    const cloze = learningTask(first.entry, first.sense!, 'cloze');
    if (cloze && (row.readingNote || !cloze.prompt.includes('_____') ||
      cloze.acceptedAnswers.some(answer => vocabularyInflectedPattern(answer, sense.pos).test(cloze.prompt)))) fail('cloze');
  }
  expect(failures.slice(0, 30), `${failures.length} lesson checks failed`).toEqual([]);
}, 120_000);

test('a different public lesson with a shared sense ID is not a personal override', () => {
  const raw = toVocabularyEntry(getVocabularyCatalogEntryById('ve-3dc0c915')!);
  const saved = resolve(raw).entry;
  expect(saved.example).toContain('test produced an abnormal result');
  const scope = { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-01-group-04' };
  const expected = resolve(raw, scope);
  const explicit = { ...scope, senseId: saved.senses[0].id };
  expect(expected.sense?.example).toContain('abnormal rise in sea temperature');
  expect(resolve(saved, explicit).sense).toEqual(expected.sense);
  expect(resolve(saved, explicit).curriculumCurrent).toBe(true);
  const personal = structuredClone(saved);
  personal.senses[0].example = 'The reading was abnormal.';
  expect(resolve(personal, explicit).sense?.example).toBe(personal.senses[0].example);
});

test('fresh submissions recognise restored teaching and reject unrelated text under the same ID', () => {
  const checked = new Set<string>();
  for (const row of lessons.filter(row => row.sense.id.startsWith('wiktionary:restored:'))) {
    const { bookId, unitId, entryId, sense, term } = row;
    const raw = toVocabularyEntry(getVocabularyCatalogEntryById(entryId)!);
    if (raw.senses.some(item => item.id === sense.id)) continue;
    const entry = resolve(raw, { bookId, unitId }).entry;
    if (bookId && unitId) entry.sources = [...entry.sources, { type: 'wordbook', bookId, unitId, id: unitId }];
    const cards = getVocabularyReviewQueue({ vocabulary: [entry] },
      { entryId, bookId, unitId, senseId: sense.id, mode: 'dictation', dueOnly: false });
    expect(cards, term).toHaveLength(1);
    const session = createVocabularySession(cards, 'dictation', {});
    session.answers[cards[0].id] = { response: term, answeredAt: session.startedAt, durationMs: 1100 };
    const committed = buildVocabularySessionCommit(emptyState(), session, cards);
    expect(committed.sessionRecord.results[0].senseId).toBe(sense.id);
    expect(committed.state.vocabulary[0].senses).toContainEqual(sense);
    const other = structuredClone(session);
    other.cardSnapshots![0].entry.senses.find(item => item.id === sense.id)!.definition = 'Another meaning.';
    expect(() => buildVocabularySessionCommit(emptyState(), other, cards)).toThrow(/stale/);
    checked.add(term);
  }
  expect([...checked]).toEqual(expect.arrayContaining(['cater', 'cotton', 'descend', 'metal']));
});
