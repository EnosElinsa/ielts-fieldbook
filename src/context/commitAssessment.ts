import type { MutableRefObject } from 'react';
import { importAssessmentText } from '../domain/assessment';
import type { StudyState } from '../domain/state';
import { makeId, nowIso } from '../domain/utils';
import { cloneCollections } from '../lib/cloneCollections';
import type { FieldbookPersistence } from './useFieldbookPersistence';

export type FeedbackRetry = {
  owner: string | null;
  epoch: number;
  text: string;
  filename: string;
  date: string;
  ids: string[];
};

// The import only appends or updates rows. Keep later local work on any row that
// changed while awaiting the RPC, including unrelated rows of the same collection.
function mergeRows<T extends { id?: string }>(before: T[], imported: T[], live: T[]): T[] {
  if (before === live) return imported;
  const original = new Map(before.map(row => [row.id, row]));
  const updates = new Map(imported.map(row => [row.id, row]));
  const existing = new Set(live.map(row => row.id));
  const merged = live.map(row => {
    if (!row.id || !updates.has(row.id)) return row;
    const previous = original.get(row.id);
    return previous === row || JSON.stringify(row) === JSON.stringify(previous) ? updates.get(row.id)! : row;
  });
  return merged.concat(imported.filter(row => row.id && !existing.has(row.id) && !original.has(row.id)));
}

/** Publish the report, pointer, corrections and any plan adjustment only after one acknowledged write. */
export async function commitAssessment(
  stateRef: MutableRefObject<StudyState>,
  setState: (state: StudyState) => void,
  queueSave: FieldbookPersistence['queueSave'],
  current: () => boolean,
  request: FeedbackRetry,
) {
  const before = stateRef.current;
  // Evidence also appends a source to the vocabulary entry. Stage that entry with
  // its review so a failed save cannot add a dangling reference in the live store.
  const vocabulary = /^##\s+Vocabulary evidence\s*$/im.test(request.text)
    ? ['vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews'] as const
    : [];
  const rows = ['sessions', 'assessments', 'errors', ...vocabulary] as const;
  const draft = cloneCollections(before, [...rows, 'plans']);
  let id = 0;
  const result = importAssessmentText(draft, request.text, request.filename, {
    id: () => request.ids[id++] ||= makeId('assessment'),
    now: () => request.date,
  });
  if (result.invalid) return { ...result, saved: false };
  if (result.duplicate && result.resolution === 'existing_link') return { ...result, saved: true };
  const plan = 'updatedPlan' in result && result.updatedPlan;
  let error = '';
  const saved = await queueSave(draft, false, false, {
    collections: plan ? [...rows, 'plans', 'profile'] : rows,
    onError: message => { error = message; },
  });
  if (!saved || !current()) return { ...result, saved: false, error };
  const live = stateRef.current;
  const merged = { ...live };
  for (const key of rows) {
    Object.assign(merged, { [key]: mergeRows<{ id?: string }>(before[key], draft[key], live[key]) });
  }
  if (plan) merged.plans = mergeRows(before.plans, draft.plans, live.plans);
  stateRef.current = merged;
  setState(merged);
  return { ...result, saved: true };
}

export function feedbackRequest(owner: string | null, epoch: number, text: string, filename: string): FeedbackRetry {
  return { owner, epoch, text, filename, ids: [], date: nowIso() };
}
