import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { hasVocabularySenseEdits, learningTask } from '../../src/domain/vocabulary/content';
import { isVocabularyReadingNote, supplementVocabularySense } from '../../src/domain/vocabulary/readiness';
import { vocabularySensePresentation } from '../../src/domain/vocabulary/dictionaryPresentation';
import type { ReadinessSupplement } from '../../src/domain/vocabulary/runtimeData';
import { getVocabularyCatalogEntryById, toVocabularyEntry } from '../helpers/vocabDataCache';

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
  expect(revisions).toHaveLength(404);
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
