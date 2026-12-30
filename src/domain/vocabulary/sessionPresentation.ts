import { isRegionalSpellingDifference } from './spelling';
import type { VocabularySessionRecord } from './session';

// Historical submissions are immutable; apply today's spelling policy to their view.
export function presentVocabularySession(record: VocabularySessionRecord): VocabularySessionRecord {
  if (record.mode !== 'dictation') return record;
  const cards = new Map(record.cardSnapshots?.map(card => [card.id, card]));
  const results = record.results.map(row => {
    if (row.result !== 'failure') return row;
    const card = cards.get(row.cardId);
    const saved = card?.entryId === row.entryId && card?.senseId === row.senseId
      ? card?.entry.senses.find(sense => sense.id === row.senseId) : undefined;
    if (!isRegionalSpellingDifference(row.expectedAnswer || row.term, row.response, saved ?? {})) return row;
    const { errorType: _errorType, ...answer } = row;
    return { ...answer, result: 'success' as const };
  });
  if (results.every((row, index) => row === record.results[index])) return record;
  return { ...record, results, summary: {
    ...record.summary,
    correct: results.filter(row => row.result === 'success').length,
    incorrect: results.filter(row => row.result === 'failure' || row.result === 'partial').length,
    pending: results.filter(row => row.result === 'pending').length,
  } };
}
