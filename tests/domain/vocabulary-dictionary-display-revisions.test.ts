import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { hasVocabularySenseEdits, learningTask } from '../../src/domain/vocabulary/content';
import { isVocabularyReadingNote, supplementVocabularySense } from '../../src/domain/vocabulary/readiness';
import { vocabularySensePresentation } from '../../src/domain/vocabulary/dictionaryPresentation';
import type { ReadinessSupplement } from '../../src/domain/vocabulary/runtimeData';
import { getVocabularyCatalogEntryById, toVocabularyEntry } from '../helpers/vocabDataCache';

const revisions = JSON.parse(readFileSync('src/domain/vocabulary/dictionaryDisplayRevisions.json', 'utf8')) as ReadinessSupplement[];

test('dictionary wording changes stay with one source and leave explicit learner edits intact', () => {
  expect(revisions).toHaveLength(387);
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
