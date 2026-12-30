import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { hasVocabularySenseEdits, learningTask } from '../../src/domain/vocabulary/content';
import { isVocabularyReadingNote, supplementVocabularySense } from '../../src/domain/vocabulary/readiness';
import { vocabularySensePresentation } from '../../src/domain/vocabulary/dictionaryPresentation';
import type { ReadinessSupplement } from '../../src/domain/vocabulary/runtimeData';
import { getDictionaryEntryData, getVocabularyCatalogEntryById, toVocabularyEntry } from '../helpers/vocabDataCache';

const revisions = JSON.parse(readFileSync('src/domain/vocabulary/dictionaryDisplayRevisions.json', 'utf8')) as ReadinessSupplement[];

test('incomplete imports keep the reading indicated by the original evidence', () => {
  const byId = (id: string) => revisions.find(row => row.senseId === 'kaikki:' + id);
  const slang = byId('ae39d35db068219eaf');
  expect(slang?.originalSense?.register).toContain('transitive');
  expect(slang?.definition).toContain('sexual activity with a first-year student');
  expect(slang?.exampleKind).toBe('reading-note');
  expect(byId('d1a2c857e0039fdb14')?.definition).toContain('four inches');
  expect(byId('8c9332c35c0056884d')?.example).toContain('8–0 run');
  expect(byId('c476d6c9b19bd49f10')?.definition).toContain('route');
  expect(byId('066d45f1bae54d66da')?.definition).toContain('work');
  expect(byId('318fbc7b7fc0b49996')?.definition).toContain('become');
  for (const row of revisions) {
    expect(row.definition, row.senseId).not.toMatch(/(?:[:;,]|\b(?:such as|of))\s*$/i);
  }
});

test('dictionary wording changes stay with one source and leave explicit learner edits intact', () => {
  expect(revisions.filter(row => row.variantId?.startsWith('vq:'))).toHaveLength(403);
  expect(revisions).toHaveLength(1920);
  for (const row of revisions) {
    const source = row.originalSense!;
    const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
    expect(current, row.senseId).toMatchObject(row.contentVariant!.afterContent);
    expect(vocabularySensePresentation(current).example, row.senseId).toBe(current.example);
    const note = row.exampleKind === 'reading-note';
    expect(isVocabularyReadingNote(row.entryId, current), row.senseId).toBe(note);
    if (note) {
      const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
      expect(learningTask({ ...entry, senses: [current] }, current, 'cloze'), row.senseId).toBeUndefined();
    }
    for (const scope of [{ kind: 'default' }, { kind: 'group', bookId: 'other', unitId: 'other' }] as const) {
      expect(supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits, scope)).toEqual(source);
    }
    for (const edit of [{ source: 'Personal note' }, { definition: 'My own meaning.' }, { example: 'My own sentence.' },
      ...(source.example ? [{ example: '' }] : [])]) {
      const edited = { ...source, ...edit };
      expect(supplementVocabularySense(row.entryId, edited, [source], hasVocabularySenseEdits, { kind: 'dictionary-source' }, source)).toEqual(edited);
    }
  }
});

test.each([
  ['kaikki:62217996750878f54f', /delegates from five countries/, /ceasefire/],
  ['kaikki:814204adfc9d8b50e9', /researchers/i, /child development/],
  ['kaikki:9a0f59970d730aed3e', /photograph the stars/, /expose the film for several minutes/],
  ['kaikki:f4ab4bf4a026df14a1', /revenue from its gift shop/, /fund school visits/],
  ['kaikki:f197b561c9659a777b', /layers of ash and clay/, /vertical section/],
] as const)('keeps the example specific to dictionary sense %s', (senseId, context, use) => {
  const row = revisions.find(item => item.senseId === senseId)!;
  const source = row.originalSense!;
  const current = supplementVocabularySense(row.entryId, source, [source], hasVocabularySenseEdits);
  const { example } = vocabularySensePresentation(current);
  expect(example).toMatch(context);
  expect(example).toMatch(use);
});

test('new dictionary examples fill blank source fields and support a gap without changing any other field', () => {
  const batch = revisions.filter(row => row.variantId?.startsWith('dictionary-sentence:'));
  expect(batch.filter(row => row.variantId?.startsWith('dictionary-sentence:01:'))).toHaveLength(360);
  expect(batch.filter(row => row.variantId?.startsWith('dictionary-sentence:02:'))).toHaveLength(165);
  expect(batch.filter(row => row.variantId?.startsWith('dictionary-sentence:03:'))).toHaveLength(128);
  expect(batch.filter(row => row.variantId?.startsWith('dictionary-sentence:04:'))).toHaveLength(139);
  expect(batch.filter(row => row.variantId?.startsWith('dictionary-sentence:05:'))).toHaveLength(150);
  expect(batch.filter(row => row.variantId?.startsWith('dictionary-sentence:06:'))).toHaveLength(135);
  expect(batch.filter(row => row.variantId?.startsWith('dictionary-sentence:07:'))).toHaveLength(140);
  expect(batch.filter(row => row.variantId?.startsWith('dictionary-sentence:08:'))).toHaveLength(150);
  expect(batch.filter(row => row.variantId?.startsWith('dictionary-sentence:09:'))).toHaveLength(150);
  expect(new Set(batch.map(row => row.example)).size).toBe(batch.length);
  for (const row of batch) {
    const entry = toVocabularyEntry(getVocabularyCatalogEntryById(row.entryId)!);
    const source = getDictionaryEntryData(entry.term.toLowerCase()).senses.find(sense => sense.id === row.senseId)!;
    expect(source, entry.term).toEqual(row.originalSense);
    expect(source.example, entry.term).toBe('');
    const current = supplementVocabularySense(entry.id, source, [source], hasVocabularySenseEdits);
    expect(current, entry.term).toEqual({
      ...source, example: row.example,
      editorial: { source: 'Fieldbook core content review', license: 'CC-BY-4.0', attribution: 'Fieldbook editorial contributors' },
    });
    const task = learningTask({ ...entry, senses: [current] }, current, 'cloze');
    expect(task?.acceptedAnswers, entry.term).toEqual([entry.term]);
    expect(task?.prompt.replace('_____', entry.term).toLowerCase(), entry.term).toBe(row.example.toLowerCase());
    const cleared = { ...current, source: 'Personal note', example: '' };
    expect(supplementVocabularySense(entry.id, cleared, [source], hasVocabularySenseEdits, { kind: 'dictionary-source' }, source)).toEqual(cleared);
  }
});
