import { vocabularyEditableSenseFields } from '../src/domain/vocabulary/runtimeData';
import type { VocabularySense } from '../src/domain/vocabulary/types';
import { dictionaryExampleText } from '../src/domain/vocabulary/dictionaryPresentation';
import { concealWord, vocabularyInflectedPattern } from '../src/domain/vocabulary/content';
import { displayHash, validateQualityCandidates, type QualityReport } from './vocabulary-quality';
// @ts-expect-error Shared with the executable dictionary audit.
import { reviewMaterialFingerprint } from './audit-vocabulary-dictionary.mjs';

const normalize = (sentence: string) => sentence.toLowerCase().trim().replace(/\s+/g, ' ');
const fields = (sense: VocabularySense) => Object.fromEntries(
  vocabularyEditableSenseFields.filter(field => Object.hasOwn(sense, field)).map(field => [field, sense[field]]),
);

/** Package original, example-only repairs for review. Never update the editorial ledger. */
export function dictionaryExampleBatch(report: QualityReport, candidates: unknown[], batch: string) {
  if (!/^\d{2,4}$/.test(batch) || !candidates.length || candidates.length > 1000) {
    throw new Error('Supply a two- to four-digit batch number and 1–1000 example candidates.');
  }
  const validation = validateQualityCandidates(report, candidates);
  if (validation.errors.length) throw new Error(validation.errors.join('\n'));
  if (validation.focusedPreviews.length !== candidates.length) throw new Error('Expected focused changes only.');
  const byId = new Map(report.work.map(row => [row.workItemId, row]));
  const examples = new Set(report.work.map(row => normalize(dictionaryExampleText(row.displaySense.example))).filter(Boolean));
  return validation.focusedPreviews.map((preview, index) => {
    const { workItemId, entryId, senseId, sense, sourceHash, referenceUrl } = preview;
    const row = byId.get(workItemId)!;
    const { originalSense, displaySense, signals } = row;
    const candidate = candidates[index] as { changes: object };
    // A blank in a teaching variant or a reference heading is a separate editorial question.
    if (!sourceHash || !originalSense || displayHash(originalSense) !== row.displayHash ||
        row.scopes.length || row.reviewStatus !== 'pending' || row.priority || row.referenceOnly || row.readingNote ||
        !signals.includes('missing-example') || displaySense.example !== '' || referenceUrl !== originalSense.sourceUrl ||
        preview.changedFields.join() !== 'example' || Object.keys(candidate.changes).join() !== 'example') {
      throw new Error('Expected an untouched empty dictionary example and its original source URL: ' + workItemId);
    }
    const prompt = concealWord(sense.example, row.term);
    if (dictionaryExampleText(sense.example) !== sense.example || !/[.!?]$/.test(sense.example) ||
        examples.has(normalize(sense.example)) || prompt.split('_____').length !== 2 ||
        prompt === sense.example || vocabularyInflectedPattern(row.term, sense.pos).test(prompt)) {
      throw new Error('Expected a unique sentence with one usable headword gap: ' + workItemId);
    }
    examples.add(normalize(sense.example));
    const editorial = { source: 'Fieldbook core content review', license: 'CC-BY-4.0', attribution: 'Fieldbook editorial contributors' };
    return {
      entryId, senseId, variantId: 'dictionary-sentence:' + batch + ':' + workItemId.slice(3),
      ...fields(sense), originalSense, previousSenses: [displaySense], referenceUrl,
      contentVariant: {
        schemaVersion: 1, workItemId, sourceView: true, sourceHash, beforeDisplayHash: row.displayHash,
        reviewedMaterialHash: reviewMaterialFingerprint(sense), afterDisplayHash: displayHash({ ...sense, editorial }),
        beforeContent: { id: senseId, ...fields(displaySense) }, afterContent: { id: senseId, ...fields(sense) },
        scopes: [{ kind: 'dictionary-source' }],
      },
    };
  });
}
