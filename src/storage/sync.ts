export const VOCABULARY_LISTS = ['vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments', 'vocabularyImportBatches', 'vocabularySessions'] as const;
export const USER_LISTS = ['sessions', 'assessments', 'errors', 'plans', 'stories', ...VOCABULARY_LISTS, 'examAttempts', 'intensiveSessions', 'examAnnotations'] as const;
export const USER_TABLES = {
  sessions: 'sessions', assessments: 'assessments', errors: 'errors', plans: 'plans', stories: 'stories',
  vocabulary: 'vocabulary', vocabularyStates: 'vocabulary_states', vocabularyEvidence: 'vocabulary_evidence',
  vocabularyReviews: 'vocabulary_reviews', vocabularyActivities: 'vocabulary_activities',
  wordbookProgress: 'wordbook_progress', wordbookEnrollments: 'wordbook_enrollments', vocabularyImportBatches: 'vocabulary_import_batches',
  vocabularySessions: 'vocabulary_sessions',
  examAttempts: 'exam_attempts', intensiveSessions: 'intensive_sessions',
  examAnnotations: 'exam_annotations',
} as const;

export type UserListKey = (typeof USER_LISTS)[number];

export type RowDiff = {
  upserts: { id: string; payload: unknown }[];
  deletes: string[];
};

const stableCache = new WeakMap<object, string>();

function stable(value: unknown) {
  // PostgreSQL jsonb and client normalization may order the same keys differently.
  // Object order is not a change; array order and actual field edits still are.
  return JSON.stringify(value ?? null, (_key, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

function stableCached(value: unknown): string {
  if (value && typeof value === 'object') {
    let cached = stableCache.get(value);
    if (cached === undefined) {
      cached = stable(value);
      stableCache.set(value, cached);
    }
    return cached;
  }
  return stable(value);
}

export function diffList(previous: unknown[], next: unknown[]): RowDiff {
  const before = new Map<string, { row: unknown; serialized?: string }>();
  (previous || []).forEach((item, index) => {
    const record = item && typeof item === 'object' ? (item as { id?: string }) : {};
    const id = String(record.id || `legacy-${index}`);
    before.set(id, { row: item });
  });
  const after = new Map<string, unknown>();
  (next || []).forEach((item, index) => {
    const record = item && typeof item === 'object' ? (item as { id?: string }) : {};
    const id = String(record.id || `legacy-${index}`);
    after.set(id, item);
  });
  const upserts: RowDiff['upserts'] = [];
  const deletes: string[] = [];
  after.forEach((payload, id) => {
    const prev = before.get(id);
    if (!prev) {
      upserts.push({ id, payload });
      return;
    }
    if (prev.row === payload) return;
    if (prev.serialized === undefined) prev.serialized = stableCached(prev.row);
    if (prev.serialized !== stableCached(payload)) upserts.push({ id, payload });
  });
  before.forEach((_entry, id) => {
    if (!after.has(id)) deletes.push(id);
  });
  return { upserts, deletes };
}

export function diffDrafts(previous: Record<string, unknown> | null, next: Record<string, unknown> | null): RowDiff {
  const before = previous && typeof previous === 'object' ? previous : {};
  const after = next && typeof next === 'object' ? next : {};
  const upserts: RowDiff['upserts'] = [];
  const deletes: string[] = [];
  Object.keys(after).forEach((id) => {
    if (stable(before[id]) !== stable(after[id])) upserts.push({ id, payload: after[id] });
  });
  Object.keys(before).forEach((id) => {
    if (!Object.prototype.hasOwnProperty.call(after, id)) deletes.push(id);
  });
  return { upserts, deletes };
}

export function profileStamp(state: {
  settings?: unknown;
  activePlanId?: unknown;
  reviewedAt?: unknown;
}) {
  return stable({
    settings: state?.settings || {},
    activePlanId: state?.activePlanId ?? null,
    reviewedAt: state?.reviewedAt ?? null,
  });
}

export function rowsToList(rows: { payload?: unknown }[] | null) {
  return (rows || []).map((row) => row.payload).filter((payload) => payload && typeof payload === 'object');
}

export function rowsToDrafts(rows: { id?: string; payload?: unknown }[] | null) {
  const drafts: Record<string, unknown> = {};
  (rows || []).forEach((row) => {
    if (!row || !row.id) return;
    drafts[String(row.id)] = row.payload;
  });
  return drafts;
}
