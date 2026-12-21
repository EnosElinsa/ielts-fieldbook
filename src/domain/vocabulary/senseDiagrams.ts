import { useEffect, useState } from 'react';
import type { ResolvedVocabularyLearningContext } from './context';
import { comparablePartOfSpeech, publishedCurriculumSenseIds } from './publishedSenseIdentity';

export type VocabularySenseDiagram = typeof import('./senseDiagrams.json')[number];

let loadedDiagrams: VocabularySenseDiagram[] | null = null;
let diagramsByEntryId: Map<string, VocabularySenseDiagram[]> | null = null;
let pendingLoad: Promise<VocabularySenseDiagram[]> | null = null;
const listeners = new Set<() => void>();

export function indexVocabularySenseDiagrams(rows: readonly VocabularySenseDiagram[]): Map<string, VocabularySenseDiagram[]> {
  const byEntryId = new Map<string, VocabularySenseDiagram[]>();
  for (const row of rows) {
    let list = byEntryId.get(row.entryId);
    if (!list) {
      list = [];
      byEntryId.set(row.entryId, list);
    }
    list.push(row);
  }
  return byEntryId;
}

/** An edited definition or another sense cannot inherit this editorial diagram. */
export function matchVocabularySenseDiagram(
  byEntryId: ReadonlyMap<string, readonly VocabularySenseDiagram[]>,
  resolved: Pick<ResolvedVocabularyLearningContext, 'entry' | 'sense'>,
): VocabularySenseDiagram | undefined {
  const sense = resolved.sense;
  if (!sense || sense.source === 'Personal note') return undefined;
  const rows = byEntryId.get(resolved.entry.id);
  if (!rows?.length) return undefined;
  const exact = rows.find(
    row => row.term === resolved.entry.term && row.senseId === sense.id && row.definition === sense.definition && row.pos === sense.pos,
  );
  if (exact) return exact;
  // A reworded but unmodified published meaning still teaches the diagrammed dictionary meaning.
  // Match only the sense's own ID, never a replaced originalSense ID from another meaning.
  const candidates = rows.filter(
    row =>
      row.term === resolved.entry.term &&
      row.senseId === sense.id &&
      comparablePartOfSpeech(row.pos) === comparablePartOfSpeech(sense.pos),
  );
  if (!candidates.length) return undefined;
  const identities = publishedCurriculumSenseIds(resolved.entry.id, sense);
  return identities.includes(sense.id) ? candidates[0] : undefined;
}

export async function loadVocabularySenseDiagrams(): Promise<VocabularySenseDiagram[]> {
  if (loadedDiagrams) return loadedDiagrams;
  if (!pendingLoad) {
    pendingLoad = import('./senseDiagrams.json')
      .then(mod => {
        const rows = mod.default as VocabularySenseDiagram[];
        loadedDiagrams = rows;
        diagramsByEntryId = indexVocabularySenseDiagrams(rows);
        listeners.forEach(notify => notify());
        return rows;
      })
      .catch(error => {
        pendingLoad = null;
        throw error;
      });
  }
  return pendingLoad;
}

export function getVocabularySenseDiagramsByEntryId(): Map<string, VocabularySenseDiagram[]> {
  return diagramsByEntryId ?? new Map();
}

export function getLoadedVocabularySenseDiagram(
  resolved: Pick<ResolvedVocabularyLearningContext, 'entry' | 'sense'>,
): VocabularySenseDiagram | undefined {
  if (!diagramsByEntryId) return undefined;
  return matchVocabularySenseDiagram(diagramsByEntryId, resolved);
}

export function useVocabularySenseDiagramsLoaded(): boolean {
  const [loaded, setLoaded] = useState(() => Boolean(loadedDiagrams));
  useEffect(() => {
    if (loadedDiagrams) {
      setLoaded(true);
      return;
    }
    let active = true;
    const notify = () => {
      if (active) setLoaded(true);
    };
    listeners.add(notify);
    void loadVocabularySenseDiagrams().catch(() => {});
    return () => {
      active = false;
      listeners.delete(notify);
    };
  }, []);
  return loaded;
}

export function useVocabularySenseDiagram(
  resolved?: Pick<ResolvedVocabularyLearningContext, 'entry' | 'sense'> | null,
): VocabularySenseDiagram | undefined {
  const loaded = useVocabularySenseDiagramsLoaded();
  return loaded && resolved ? getLoadedVocabularySenseDiagram(resolved) : undefined;
}
