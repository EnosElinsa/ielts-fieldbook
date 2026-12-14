import { migrateState, VOCABULARY_COLLECTIONS, EXAM_COLLECTIONS, type StudyState } from './state';

type MergeableRow = {
  id?: string;
  updatedAt?: string | null;
  date?: string | null;
  createdAt?: string | null;
};

const IMMUTABLE_VOCABULARY_COLLECTIONS = new Set<string>([
  'vocabularyEvidence',
  'vocabularyReviews',
  'vocabularyActivities',
  'vocabularyImportBatches',
  'vocabularySessions',
]);

export type BackupValidationResult =
  | { valid: true; counts: Record<string, number>; reason?: undefined }
  | { valid: false; reason: string; counts?: Record<string, number> };

export function validateBackup(payload: unknown): BackupValidationResult {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, reason: 'The backup is not a data file.' };
  }
  const source = payload as Record<string, unknown>;
  const recognized = ['sessions', 'assessments', 'lexicon', 'errors', 'drafts', 'settings', 'plans', 'stories', ...VOCABULARY_COLLECTIONS, ...EXAM_COLLECTIONS]
    .some(key => Object.prototype.hasOwnProperty.call(source, key));
  if (!recognized) return { valid: false, reason: 'No study data found in this file.' };
  for (const key of ['sessions', 'assessments', 'lexicon', 'errors', 'plans', 'stories', ...VOCABULARY_COLLECTIONS, ...EXAM_COLLECTIONS]) {
    if (source[key] !== undefined && !Array.isArray(source[key])) return { valid: false, reason: `${key} is not a list.` };
  }
  const counts: Record<string, number> = {
    sessions: Array.isArray(source.sessions) ? source.sessions.length : 0,
    assessments: Array.isArray(source.assessments) ? source.assessments.length : 0,
    errors: Array.isArray(source.errors) ? source.errors.length : 0,
    plans: Array.isArray(source.plans) ? source.plans.length : 0,
    stories: Array.isArray(source.stories) ? source.stories.length : 0,
  };
  const migrated = migrateState(source);
  VOCABULARY_COLLECTIONS.forEach(key => { counts[key] = migrated[key].length; });
  EXAM_COLLECTIONS.forEach(key => { counts[key] = migrated[key].length; });
  return { valid: true, counts };
}

export function mergeById<T extends { id?: string }>(current: T[], incoming: T[]): T[] {
  const map = new Map<string, T>();
  incoming.concat(current).forEach((item, index) => map.set(item.id || `legacy-${index}`, item));
  return Array.from(map.values());
}

function mergeVocabularyRows<T extends MergeableRow>(current: T[], incoming: T[], immutable = false): T[] {
  const map = new Map<string, T>();
  current.forEach((row, index) => map.set(row.id || `current-${index}`, row));
  incoming.forEach((row, index) => {
    const id = row.id || `incoming-${index}`;
    const previous = map.get(id);
    const timestamp = (value: MergeableRow) => Date.parse(value.updatedAt || value.date || value.createdAt || '') || 0;
    if (!previous || (!immutable && timestamp(row) > timestamp(previous))) map.set(id, row);
  });
  return Array.from(map.values());
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function mergeSettings(currentSettings: unknown, incomingSettings: unknown): Record<string, unknown> {
  const base = isPlainObject(currentSettings) ? currentSettings : {};
  if (!isPlainObject(incomingSettings)) return base;
  const merged: Record<string, unknown> = Object.assign({}, base, incomingSettings);
  if (isPlainObject(base.planning) || isPlainObject(incomingSettings.planning)) {
    const leftPlanning = isPlainObject(base.planning) ? base.planning : {};
    const rightPlanning = isPlainObject(incomingSettings.planning) ? incomingSettings.planning : {};
    const mergedPlanning: Record<string, unknown> = Object.assign({}, leftPlanning, rightPlanning);
    if (isPlainObject(leftPlanning.weights) || isPlainObject(rightPlanning.weights)) {
      mergedPlanning.weights = Object.assign(
        {},
        isPlainObject(leftPlanning.weights) ? leftPlanning.weights : {},
        isPlainObject(rightPlanning.weights) ? rightPlanning.weights : {},
      );
    }
    if (isPlainObject(leftPlanning.week) || isPlainObject(rightPlanning.week)) {
      mergedPlanning.week = Object.assign(
        {},
        isPlainObject(leftPlanning.week) ? leftPlanning.week : {},
        isPlainObject(rightPlanning.week) ? rightPlanning.week : {},
      );
    }
    merged.planning = mergedPlanning;
  }
  if (isPlainObject(base.vocabulary) || isPlainObject(incomingSettings.vocabulary)) {
    merged.vocabulary = Object.assign(
      {},
      isPlainObject(base.vocabulary) ? base.vocabulary : {},
      isPlainObject(incomingSettings.vocabulary) ? incomingSettings.vocabulary : {},
    );
  }
  return merged;
}

export function mergeBackup(current: unknown, incoming: unknown, options?: { includeSettings?: boolean }): StudyState {
  const settings = Object.assign({ includeSettings: false }, options || {});
  const left = migrateState(current);
  const right = migrateState(incoming);
  left.questions = mergeById(left.questions, right.questions);
  left.sessions = mergeById(left.sessions, right.sessions);
  left.assessments = mergeById(left.assessments, right.assessments);
  const leftMutable = left as unknown as Record<string, unknown>;
  VOCABULARY_COLLECTIONS.forEach(key => {
    leftMutable[key] = mergeVocabularyRows(
      left[key] as MergeableRow[],
      right[key] as MergeableRow[],
      IMMUTABLE_VOCABULARY_COLLECTIONS.has(key),
    );
  });
  EXAM_COLLECTIONS.forEach(key => {
    leftMutable[key] = mergeVocabularyRows(left[key] as MergeableRow[], right[key] as MergeableRow[]);
  });
  left.errors = mergeById(left.errors, right.errors);
  left.plans = mergeById(left.plans, right.plans);
  left.stories = mergeById(left.stories, right.stories);
  left.drafts = Object.assign({}, right.drafts, left.drafts);
  if (settings.includeSettings && isPlainObject(incoming) && isPlainObject(incoming.settings)) {
    (left as unknown as Record<string, unknown>).settings = mergeSettings(left.settings, incoming.settings);
  }
  return migrateState(left);
}
