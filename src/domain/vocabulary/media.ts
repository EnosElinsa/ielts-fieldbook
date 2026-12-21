export * from './audioMedia';
import type { ResolvedVocabularyLearningContext } from './context';
import senseDiagrams from './senseDiagrams.json';
import { indexVocabularySenseDiagrams, matchVocabularySenseDiagram } from './senseDiagrams';

export type VocabularySenseDiagram = typeof senseDiagrams[number];
const senseDiagramsByEntryId = indexVocabularySenseDiagrams(senseDiagrams);

/** An edited definition or another sense cannot inherit this editorial diagram. */
export function getVocabularySenseDiagram(
  resolved: Pick<ResolvedVocabularyLearningContext, 'entry' | 'sense'>,
): VocabularySenseDiagram | undefined {
  return matchVocabularySenseDiagram(senseDiagramsByEntryId, resolved);
}
