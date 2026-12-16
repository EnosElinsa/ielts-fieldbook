import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { hasVocabularySenseEdits, learningTask, publicVocabularyExample, reviewedEntry } from '../../src/domain/vocabulary/content';
import { isVocabularyReadingNote, supplementVocabularySense } from '../../src/domain/vocabulary/readiness';
import type { VocabularyEntry, VocabularySense } from '../../src/domain/vocabulary/types';
import { resolveVocabularyLearningContext } from '../../src/domain/vocabulary/context';
import ledger from '../../src/domain/vocabulary/dictionaryReviewLedger.json';
import corrections from '../../src/domain/vocabulary/readinessCorrections.json';
import previousRelease from '../../src/domain/vocabulary/resourceDictionaryRound2Baseline.json';
import previousPatternTask from '../../src/domain/vocabulary/resourceDictionaryRound10TaskBaseline.json';
import restoredSources from '../../src/domain/vocabulary/dictionarySenseSources.json';
import { addVocabularyItem, normalizeVocabularyCollections } from '../../src/domain/vocabulary';
import { evaluateVocabularySessionAnswer } from '../../src/domain/vocabulary/session';
import type { ReviewCard } from '../../src/domain/vocabulary/types';
import { emptyState } from '../../src/domain';
const index = JSON.parse(readFileSync('public/dictionary/index.json', 'utf8'));
const catalog = JSON.parse(readFileSync('scripts/data/vocabulary-catalog.json', 'utf8'));
const entry = catalog.entries.find((e: VocabularyEntry) => e.term === 'bank') as VocabularyEntry;
const raw = JSON.parse(readFileSync(`public/dictionary/${index.bank}`, 'utf8')).senses.find((s: VocabularySense) => s.id === 'kaikki:c130710755a265600e') as VocabularySense;

test('the dictionary example pilot supplements only the reviewed source identities', () => {
  const rows = corrections.filter(row => 'variantId' in row && row.variantId?.startsWith('dictionary-example:'));
  expect(rows).toHaveLength(238);
  for (const row of rows) {
    const source = row.originalSense as VocabularySense;
    const resolved = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
    expect(resolved).toMatchObject({ id: row.senseId, definition: source.definition, pos: source.pos, example: row.example });
    expect(supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits, { kind: 'default' })).toEqual(source);
    const personal = { ...source, example: 'An example I wrote for this sense.' };
    expect(supplementVocabularySense(row.entryId, personal, [source], hasVocabularySenseEdits, { kind: 'dictionary-source' }, source)).toEqual(personal);
  }
});

test('the clarified pattern choices upgrade an untouched saved task while preserving a custom exercise', () => {
  const row = previousPatternTask.restoreCorrections[0];
  const previous = { ...row.originalSense, definition: row.definition, example: row.example, usage: row.usage, collocations: row.collocations, distinctions: row.distinctions, distinctionTask: row.distinctionTask, synonyms: row.synonyms, antonyms: row.antonyms, wordFamily: row.wordFamily, register: row.register } as VocabularySense;
  expect(supplementVocabularySense(row.entryId, previous, [], hasVocabularySenseEdits).distinctionTask?.answer).toBe('AB (both letters uppercase)');
  const personal = { ...previous, distinctionTask: { ...previous.distinctionTask!, prompt: 'Choose _____ for our classroom exercise.' } };
  expect(supplementVocabularySense(row.entryId, personal, [], hasVocabularySenseEdits)).toEqual(personal);
});

test('a cleared additional dictionary example can display a separate exact public reading without replacing the saved notes', () => {
  const row = corrections.find(row => row.entryId === 've-6ae618ee' && row.senseId === 'kaikki:9675d890071f3124f9')!;
  const selected = supplementVocabularySense(row.entryId, row.originalSense as VocabularySense, [], () => false);
  const personal = { ...selected, example: '' };
  const fallback = publicVocabularyExample(row.entryId, personal);
  expect(fallback?.example).toBe(row.example);
  expect(isVocabularyReadingNote(row.entryId, fallback!.sense)).toBe(true);
  expect(personal.example).toBe('');
  expect(publicVocabularyExample(row.entryId, { ...personal, definition: 'A different meaning from our class.' })).toBeUndefined();
});

test.each(corrections.filter(row => 'exampleKind' in row && row.exampleKind === 'reading-note'))('a reading explanation for $entryId/$senseId is not a sentence-gap exercise', row => {
  const base = catalog.entries.find((e: VocabularyEntry) => e.id === row.entryId) as VocabularyEntry;
  const selected = supplementVocabularySense(row.entryId, row.originalSense as VocabularySense, [row.originalSense as VocabularySense], hasVocabularySenseEdits);
  expect(isVocabularyReadingNote(base.id, selected)).toBe(true);
  expect(learningTask({ ...base, senses: [selected] }, selected, 'cloze')).toBeUndefined();
  expect(isVocabularyReadingNote('another-entry', selected)).toBe(false);
  for (const patch of [{ definition: 'My own interpretation.' }, { example: 'My personal sentence.' }, { pos: 'other' }, { source: 'Personal note' }]) {
    expect(isVocabularyReadingNote(base.id, { ...selected, ...patch })).toBe(false);
  }
});

test('a learner’s replacement sentence can be used for a sentence gap after a historical reading explanation', () => {
  const row = corrections.find(row => row.entryId === 've-649a8d90' && row.senseId === 'kaikki:a0e69a49931b08846d')!;
  const base = catalog.entries.find((e: VocabularyEntry) => e.id === row.entryId) as VocabularyEntry;
  const selected = supplementVocabularySense(row.entryId, row.originalSense as VocabularySense, [], hasVocabularySenseEdits);
  const personal = { ...selected, example: 'In the historical passage, object refers to an outward appearance.' };
  expect(isVocabularyReadingNote(base.id, personal)).toBe(false);
  expect(learningTask({ ...base, senses: [personal] }, personal, 'cloze')?.acceptedAnswers).toEqual(['object']);
});

test('a selected additional sense keeps its enrichment and its own distinction exercise on reopening', () => {
  const selected = supplementVocabularySense(entry.id, raw, [raw], hasVocabularySenseEdits);
  const saved = { ...entry, senses: [structuredClone(selected), ...entry.senses] };
  expect(reviewedEntry(saved).senses.find(s => s.id === raw.id)?.collocations).toContain('river bank');
  const task = learningTask(saved, selected, 'distinction');
  expect(task?.options).toEqual(['land along the water', 'a financial institution']);
  expect(task?.acceptedAnswers).toEqual(['land along the water']);
  expect(task?.prompt).toBe('In “the bank of the river”, bank names _____.');
});

test('intentional edits to a selected dictionary meaning remain intact', () => {
  const selected = supplementVocabularySense(entry.id, raw, [raw], hasVocabularySenseEdits);
  const edited = { ...selected, definition: 'The river edge we surveyed in class.', example: '', collocations: [], distinctions: [] };
  expect(supplementVocabularySense(entry.id, edited, [raw], hasVocabularySenseEdits)).toEqual(edited);
});

test('clearing only a supplemented note remains an intentional edit', () => {
  const selected = supplementVocabularySense(entry.id, raw, [raw], hasVocabularySenseEdits);
  for (const patch of [{ collocations: [] }, { distinctions: [] }, { example: '' }]) {
    const edited = { ...selected, ...patch };
    expect(supplementVocabularySense(entry.id, edited, [raw], hasVocabularySenseEdits)).toEqual(edited);
  }
});

test('saving a dictionary choice retains the exercise and both source and editorial attribution', () => {
  const selected = supplementVocabularySense(entry.id, raw, [raw], hasVocabularySenseEdits);
  const state = emptyState();
  const result = addVocabularyItem(state, { ...entry, senses: [selected] });
  const saved = result.item!.senses.find(s => s.id === selected.id)!;
  expect(saved.distinctionTask).toEqual(selected.distinctionTask);
  expect(saved.editorial).toEqual(selected.editorial);
  expect(saved.sourceUrl).toBe(selected.sourceUrl);
});

test.each(ledger.records)('$term/$senseId survives selection, reopening and targeted practice', row => {
  const base = catalog.entries.find((e: VocabularyEntry) => e.id === row.entryId) as VocabularyEntry;
  const original = (JSON.parse(readFileSync(`public/dictionary/${index[row.term]}`, 'utf8')).senses.find((s: VocabularySense) => s.id === row.senseId) || restoredSources.find(s => s.term === row.term && s.sense.id === row.senseId)?.sense) as VocabularySense;
  expect(original, `missing independent source for ${row.term}/${row.senseId}`).toBeDefined();
  const sourceVariant = corrections.find(s => s.entryId === row.entryId && s.senseId === row.senseId && 'contentVariant' in s && s.contentVariant?.sourceView);
  const correction = sourceVariant || corrections.find(s => s.entryId === row.entryId && s.senseId === row.senseId)!;
  const fields = ['definition','example','pos','collocations','usage','synonyms','antonyms','distinctions','distinctionTask','wordFamily','register'];
  const expected = 'contentVariant' in correction && correction.contentVariant ? correction.contentVariant.afterContent : {...original,...Object.fromEntries(fields.filter(field=>(correction as any)[field]!==undefined).map(field=>[field,(correction as any)[field]]))};
  const selected = supplementVocabularySense(row.entryId, original, [original], hasVocabularySenseEdits);
  expect(selected.definition).toBe(expected.definition);
  expect(selected.example).toBe(expected.example);
  expect(selected.collocations).toEqual(expected.collocations);
  for (const field of ['synonyms', 'antonyms', 'wordFamily', 'register'] as const) if (field in expected) expect(selected[field]).toEqual(expected[field as keyof typeof expected]);
  const normalized = normalizeVocabularyCollections({ vocabulary: [{ ...base, senses: [original] }] }).vocabulary[0];
  expect(resolveVocabularyLearningContext(normalized, { senseId: row.senseId }).sense?.example).toBe(expected.example);
  const saved = { ...base, senses: [selected, ...base.senses.filter(s => s.id !== selected.id)] };
  const reopened = resolveVocabularyLearningContext(saved, { senseId: selected.id });
  expect(reopened.sense?.definition).toBe(selected.definition);
  expect(reopened.sense?.collocations).toEqual(selected.collocations);
  if ('distinctionTask' in expected && expected.distinctionTask) {
    const task = learningTask(reopened.entry, reopened.sense!, 'distinction');
    expect(task?.acceptedAnswers).toEqual([expected.distinctionTask.answer]);
    expect(task?.prompt).toBe(expected.distinctionTask.prompt);
    const card = { id: `${base.id}:${selected.id}:distinction`, entryId: base.id, senseId: selected.id, entry: saved, mode: 'distinction', task } as ReviewCard;
    for (const option of expected.distinctionTask.options) expect(evaluateVocabularySessionAnswer(card, option).result, `option: ${option}`).toBe(option === expected.distinctionTask.answer ? 'success' : 'failure');
  }
});

test('serializing the same distinction task in a different key order is not a learner edit', () => {
  const selected = supplementVocabularySense(entry.id, raw, [raw], hasVocabularySenseEdits);
  const task = selected.distinctionTask!;
  const saved = { ...selected, distinctionTask: { prompt: task.prompt, answer: task.answer, options: task.options, explanation: task.explanation } };
  expect(hasVocabularySenseEdits(saved, [selected])).toBe(false);
});

test('reviewed examples do not expose dictionary extraction tags as usage advice', () => {
  const source = JSON.parse(readFileSync(`public/dictionary/${index.current}`, 'utf8')).senses.find((s: VocabularySense) => s.id === 'kaikki:37eef87266f9b4a5fe');
  const selected = supplementVocabularySense('ve-eab4f1ac', source, [source], hasVocabularySenseEdits);
  expect(selected.usage).toBe('');
});

test('a previously published example upgrades while edited personal notes stay untouched', () => {
  const previous = previousRelease.restoreCorrections.find(row => row.entryId === 've-574b25de')!;
  const original = previous.originalSense;
  const saved = { ...original, example: previous.example } as VocabularySense;
  const base = catalog.entries.find((row: VocabularyEntry) => row.id === previous.entryId) as VocabularyEntry;
  const current = corrections.find(row => row.entryId === previous.entryId && row.senseId === previous.senseId)!;
  expect(supplementVocabularySense(base.id, saved, [original], hasVocabularySenseEdits).example).toBe(current.example);
  expect(resolveVocabularyLearningContext({ ...base, senses: [saved] }, { senseId: saved.id }).sense?.example).toBe(current.example);
  const personal = { ...saved, definition: 'The physical substance from our class.', example: '' };
  expect(supplementVocabularySense(base.id, personal, [saved], hasVocabularySenseEdits)).toEqual(personal);
});
