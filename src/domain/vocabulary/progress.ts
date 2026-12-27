// Shared learning evidence. Each call only reads the supplied account state.
import { VOCABULARY_CATALOG } from './catalog';
import { vocabularyTeachingRevision } from './runtimeData';
import { catalogVocabularyEntry } from './content';
import { normalizeVocabularyBookId, normalizeVocabularyScope, normalizeVocabularyUnitId } from './identities';
import { getVocabularyReviewQueue } from './index';
import { createVocabularyMasteryIndex, getVocabularySliceVersion } from './mastery';
import { vocabularyLearningTimeline } from './timeline';
import type { ReviewCard, ReviewQueueFilter, VocabularyEntry, VocabularyEvidence, VocabularyReview, VocabularyState, VocabularyStore } from './types';
import type { VocabularySessionRecord } from './session';
export type GroupProgress = 'Not started' | 'In progress' | 'Studied';
type Group = { id: string; bookId: string; studyEntryIds?: string[]; entryIds?: string[]; archivedEntryIds?: string[]; totalSourceWords?: number };
type WordbookProgressRow = NonNullable<VocabularyStore['wordbookProgress']>[number];
type GroupAttemptRow = NonNullable<VocabularyStore['vocabularyGroupAttempts']>[number];

const EMPTY_VOCABULARY: VocabularyEntry[] = [];
const EMPTY_STATES: VocabularyState[] = [];
const EMPTY_REVIEWS: VocabularyReview[] = [];
const EMPTY_EVIDENCE: VocabularyEvidence[] = [];
const EMPTY_SESSIONS: VocabularySessionRecord[] = [];
const EMPTY_PROGRESS: WordbookProgressRow[] = [];
const EMPTY_ATTEMPTS: GroupAttemptRow[] = [];

function catalogVersionKey(state: Partial<VocabularyStore>): string {
  const rev = (state as { catalogRevision?: unknown }).catalogRevision ?? '';
  return `${vocabularyTeachingRevision}:${String(rev)}:${VOCABULARY_CATALOG.memberships.length}:${VOCABULARY_CATALOG.units?.length ?? 0}:${VOCABULARY_CATALOG.entries?.length ?? 0}`;
}

function sliceSignature(
  vocabulary: readonly VocabularyEntry[],
  states: readonly VocabularyState[],
  reviews: readonly VocabularyReview[],
  evidence: readonly VocabularyEvidence[],
  sessions: readonly VocabularySessionRecord[],
  progress: readonly WordbookProgressRow[],
): string {
  return `${vocabulary.length}:${getVocabularySliceVersion(vocabulary)}|${states.length}:${getVocabularySliceVersion(states)}|${reviews.length}:${getVocabularySliceVersion(reviews)}|${evidence.length}:${getVocabularySliceVersion(evidence)}|${sessions.length}:${getVocabularySliceVersion(sessions)}|${progress.length}:${getVocabularySliceVersion(progress)}`;
}

function getSliceCacheMap<T>(
  root: WeakMap<object, unknown>,
  vocabulary: readonly VocabularyEntry[],
  states: readonly VocabularyState[],
  reviews: readonly VocabularyReview[],
  evidence: readonly VocabularyEvidence[],
  sessions: readonly VocabularySessionRecord[],
  progress: readonly WordbookProgressRow[],
): Map<string, T> {
  let m1 = root.get(vocabulary) as WeakMap<object, unknown> | undefined;
  if (!m1) { m1 = new WeakMap(); root.set(vocabulary, m1); }
  let m2 = m1.get(states) as WeakMap<object, unknown> | undefined;
  if (!m2) { m2 = new WeakMap(); m1.set(states, m2); }
  let m3 = m2.get(reviews) as WeakMap<object, unknown> | undefined;
  if (!m3) { m3 = new WeakMap(); m2.set(reviews, m3); }
  let m4 = m3.get(evidence) as WeakMap<object, unknown> | undefined;
  if (!m4) { m4 = new WeakMap(); m3.set(evidence, m4); }
  let m5 = m4.get(sessions) as WeakMap<object, Map<string, T>> | undefined;
  if (!m5) { m5 = new WeakMap(); m4.set(sessions, m5); }
  let map = m5.get(progress);
  if (!map) { map = new Map<string, T>(); m5.set(progress, map); }
  return map;
}

const learnedIdsCache = new WeakMap<object, unknown>();
const dueQueueCache = new WeakMap<object, unknown>();

function historicalAttempt(row: WordbookProgressRow & { sourceRecord?: { id?: unknown; book_hierarchy_id?: unknown; book_id?: unknown; correct_rate?: unknown } }): boolean {
  const record = row.sourceRecord;
  return Boolean(record && String(record.id || '').trim() && normalizeVocabularyUnitId(String(record.book_hierarchy_id || row.unitId)) === normalizeVocabularyUnitId(String(row.unitId)) && (!record.book_id || normalizeVocabularyBookId(String(row.bookId)) === normalizeVocabularyBookId(String(record.book_id)))
    && record.correct_rate !== null && record.correct_rate !== undefined && String(record.correct_rate).trim() !== '' && Number.isFinite(Number(record.correct_rate)));
}

type GroupSessionIndex = {
  signature: string;
  progressByGroup: Map<string, WordbookProgressRow[]>;
  allSessions: (VocabularySessionRecord | (GroupAttemptRow & { results: VocabularySessionRecord['results'] }))[];
};

const groupSessionIndexCache = new WeakMap<object, unknown>();

function buildGroupSessionIndex(
  reviews: readonly VocabularyReview[],
  sessions: readonly VocabularySessionRecord[],
  attempts: readonly GroupAttemptRow[],
  progressRows: readonly WordbookProgressRow[],
  signature: string,
): GroupSessionIndex {
  const progressByGroup = new Map<string, WordbookProgressRow[]>();
  for (const row of progressRows) {
    const key = `${row.bookId}\0${String(row.unitId)}`;
    let list = progressByGroup.get(key);
    if (!list) {
      list = [];
      progressByGroup.set(key, list);
    }
    list.push(row);
  }
  const loaded = new Set(sessions.map(session => session.id));
  const reviewsBySession = new Map<string, NonNullable<VocabularyStore['vocabularySessions']>[number]['results']>();
  for (const review of reviews) {
    // Older session reviews predate the explicit sessionId field. Their exact
    // generated suffix identifies the session without guessing at colon splits.
    const suffix = `:${review.entryId}:${review.senseId}:${review.mode}`;
    const sessionId = review.sessionId || (review.id?.endsWith(suffix) ? review.id.slice(0, -suffix.length) : undefined);
    if (!sessionId) continue;
    const result = { entryId: review.entryId, senseId: review.senseId, response: review.response || '' } as NonNullable<VocabularyStore['vocabularySessions']>[number]['results'][number];
    let answers = reviewsBySession.get(sessionId);
    if (!answers) {
      answers = [];
      reviewsBySession.set(sessionId, answers);
    }
    answers.push(result);
  }
  const light = attempts
    .filter(session => !loaded.has(session.id))
    .map(session => ({ ...session, results: reviewsBySession.get(session.id) || [] }));
  return {
    signature,
    progressByGroup,
    allSessions: [...sessions, ...light],
  };
}

function getGroupSessionIndex(state: Partial<VocabularyStore>): GroupSessionIndex {
  const reviews = state.vocabularyReviews || EMPTY_REVIEWS;
  const sessions = state.vocabularySessions || EMPTY_SESSIONS;
  const attempts = state.vocabularyGroupAttempts || EMPTY_ATTEMPTS;
  const progressRows = state.wordbookProgress || EMPTY_PROGRESS;
  const signature = `${reviews.length}:${getVocabularySliceVersion(reviews)}|${sessions.length}:${getVocabularySliceVersion(sessions)}|${attempts.length}:${getVocabularySliceVersion(attempts)}|${progressRows.length}:${getVocabularySliceVersion(progressRows)}`;

  if (reviews.length + sessions.length + attempts.length <= 16) {
    return buildGroupSessionIndex(reviews, sessions, attempts, progressRows, signature);
  }

  let m1 = groupSessionIndexCache.get(reviews) as WeakMap<object, unknown> | undefined;
  if (!m1) { m1 = new WeakMap(); groupSessionIndexCache.set(reviews, m1); }
  let m2 = m1.get(sessions) as WeakMap<object, unknown> | undefined;
  if (!m2) { m2 = new WeakMap(); m1.set(sessions, m2); }
  let m3 = m2.get(attempts) as WeakMap<object, GroupSessionIndex> | undefined;
  if (!m3) { m3 = new WeakMap(); m2.set(attempts, m3); }
  const cached = m3.get(progressRows);
  if (cached && cached.signature === signature) return cached;

  const built = buildGroupSessionIndex(reviews, sessions, attempts, progressRows, signature);
  m3.set(progressRows, built);
  return built;
}

function groupStudyEntryIds(state: Partial<VocabularyStore>, rawBookId: string, rawUnitId: string, suppliedGroup?: Group): string[] {
  const { bookId, unitId } = normalizeVocabularyScope({ bookId: rawBookId, unitId: rawUnitId });
  const units = VOCABULARY_CATALOG.units || [];
  const catalogGroup = units.find(row => row.bookId === bookId && row.id === unitId);
  let memberIds: string[];
  if (suppliedGroup?.studyEntryIds) {
    memberIds = suppliedGroup.studyEntryIds;
  } else {
    const members = (VOCABULARY_CATALOG.memberships || [])
      .filter(row => row.bookId === bookId && row.unitId === unitId)
      .slice()
      .sort((a, b) => (a.order || 0) - (b.order || 0));
    const metadataIds: string[] = suppliedGroup?.entryIds || catalogGroup?.entryIds || [];
    memberIds = [...metadataIds, ...members.map(row => row.entryId)];
  }
  const archived = new Set<string>(suppliedGroup?.archivedEntryIds || catalogGroup?.archivedEntryIds || []);
  const saved = createVocabularyMasteryIndex(state).entriesById;
  const hasCatalogEntries = Boolean(VOCABULARY_CATALOG.entries?.length);
  const seen = new Set<string>();
  const entryIds: string[] = [];
  for (const id of memberIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const entry = saved.get(id) || (hasCatalogEntries ? catalogVocabularyEntry(id) : undefined);
    if (archived.has(id) || entry?.tags.includes('archived')) continue;
    entryIds.push(id);
  }
  return entryIds;
}

export function vocabularyGroupProgress(state: Partial<VocabularyStore>, group: Group, learnedIds?: Set<string>): GroupProgress {
  const ids = groupStudyEntryIds(state, group.bookId, group.id, group);
  const sessionIndex = getGroupSessionIndex(state);
  const rows = sessionIndex.progressByGroup.get(`${group.bookId}\0${String(group.id)}`) || EMPTY_PROGRESS;
  if (rows.some(historicalAttempt)) return 'Studied';
  if (!ids.length) return 'Not started';
  let partial = rows.some(row => row.completedEntryIds?.length);
  const batchAnswered = new Set<string>();
  for (const session of sessionIndex.allSessions) {
    if (session.status !== 'submitted' || session.mode === 'audio') continue;
    const selected = session.selection ? session.selection.kind === 'unit' && session.selection.bookId === group.bookId && session.selection.unitId === group.id
      : session.filter?.bookId === group.bookId && session.filter?.unitId === group.id && session.filter.dueOnly === false && !session.filter.wrongOnly;
    const answered = new Set((session.results || []).filter(result => String(result.response || '').trim()).map(result => result.entryId));
    if (session.selection?.kind === 'learning-batch' && session.selection.bookId === group.bookId && session.selection.unitId === group.id) {
      const targets = session.selection.cards;
      for (const result of session.results || []) {
        if (String(result.response || '').trim() && targets.some(ref => ref.entryId === result.entryId && ref.senseId === result.senseId)) batchAnswered.add(result.entryId);
      }
    }
    if (ids.some(id => answered.has(id))) partial = true;
    // Specialist subsets can contribute evidence but cannot complete the group.
    if (selected && ids.every(id => answered.has(id))) return 'Studied';
  }
  const learned = learnedIds || getLearnedVocabularyIds(state);
  if (ids.every(id => batchAnswered.has(id))) return 'Studied';
  if (ids.some(id => learned.has(id))) partial = true;
  return partial ? 'In progress' : 'Not started';
}

export function getLearnedVocabularyIds(
  state: Partial<VocabularyStore>,
  options?: { ignoreVocabularyStates?: boolean },
): Set<string> {
  const ignoreStates = Boolean(options?.ignoreVocabularyStates);
  const vocabulary = state.vocabulary || EMPTY_VOCABULARY;
  const vocabularyStates = ignoreStates ? EMPTY_STATES : (state.vocabularyStates || EMPTY_STATES);
  const vocabularyReviews = state.vocabularyReviews || EMPTY_REVIEWS;
  const vocabularyEvidence = state.vocabularyEvidence || EMPTY_EVIDENCE;
  const vocabularySessions = state.vocabularySessions || EMPTY_SESSIONS;
  const wordbookProgress = state.wordbookProgress || EMPTY_PROGRESS;
  const signature = sliceSignature(vocabulary, vocabularyStates, vocabularyReviews, vocabularyEvidence, vocabularySessions, wordbookProgress);
  const cacheKey = `${ignoreStates ? '1' : '0'}:${catalogVersionKey(state)}`;

  const bucket = getSliceCacheMap<{ signature: string; value: Set<string> }>(
    learnedIdsCache,
    vocabulary,
    vocabularyStates,
    vocabularyReviews,
    vocabularyEvidence,
    vocabularySessions,
    wordbookProgress,
  );
  const cached = bucket.get(cacheKey);
  if (cached && cached.signature === signature) return cached.value;

  const learned = new Set<string>();
  // Planning and Today can evaluate thousands of scheduled meanings on resume.
  // Index the account history once instead of scanning it for every schedule.
  const reviewed = new Set<string>();
  const attempted = new Set<string>();
  for (const review of vocabularyReviews) {
    reviewed.add(review.entryId);
    if (String(review.response || '').trim() || review.imported && review.result !== 'pending') attempted.add(review.entryId);
  }
  for (const item of vocabularyStates) {
    if ((!reviewed.has(item.entryId) || attempted.has(item.entryId))
      && Object.values(item.cards || {}).some(card => card?.due && Number.isFinite(new Date(card.due).getTime()))) learned.add(item.entryId);
    if (item.manualStatus && item.manualStatus !== 'new') learned.add(item.entryId);
  }
  attempted.forEach(id => learned.add(id));
  for (const item of vocabularyEvidence) {
    if (item.mode && item.verification !== 'pending' && (String(item.response || '').trim() || item.imported || (item.verification === 'objective' && !('response' in item)))) {
      learned.add(item.entryId);
    }
  }
  for (const session of vocabularySessions) {
    if (session.status !== 'submitted' || session.mode === 'audio') continue;
    for (const result of session.results || []) {
      if (String(result.response || '').trim()) learned.add(result.entryId);
    }
  }
  const attemptedGroups = new Set<string>();
  for (const row of wordbookProgress) {
    for (const id of row.completedEntryIds || []) learned.add(id);
    if (historicalAttempt(row)) attemptedGroups.add(`${row.bookId}:${row.unitId}`);
  }
  if (attemptedGroups.size) {
    for (const item of VOCABULARY_CATALOG.memberships) {
      if (attemptedGroups.has(`${item.bookId}:${item.unitId}`)) learned.add(item.entryId);
    }
    for (const entry of vocabulary) {
      if ((entry.sources || []).some(source => attemptedGroups.has(`${source.bookId}:${source.unitId}`))) {
        learned.add(entry.id);
      }
    }
  }

  if (bucket.size >= 32) bucket.clear();
  bucket.set(cacheKey, { signature, value: learned });
  return learned;
}

// Today counts all scheduled, supported modes, including those that do not
// qualify for the learned-only practice queue. Store a number, never a card.
type DueCount = { entries: object; signature: string; from: number; until: number; count: number };
const dueCounts = new WeakMap<object, WeakMap<object, DueCount>>();
export function countDueVocabularyCards({ vocabulary, vocabularyStates }: Partial<VocabularyStore>, now: Date) {
  if (!vocabulary?.length || !vocabularyStates?.length) return 0;
  const at = now.getTime();
  const signature = [vocabularyTeachingRevision, vocabulary.length, getVocabularySliceVersion(vocabulary),
    vocabularyStates.length, getVocabularySliceVersion(vocabularyStates)].join(':');
  let byStates = dueCounts.get(vocabulary);
  if (!byStates) { byStates = new WeakMap(); dueCounts.set(vocabulary, byStates); }
  const previous = byStates.get(vocabularyStates);
  if (previous && previous.signature === signature && previous.entries === VOCABULARY_CATALOG.entries &&
      previous.from <= at && at < previous.until) return previous.count;
  let until = Infinity;
  const scheduled = new Set<string>();
  for (const row of vocabularyStates) {
    for (const card of Object.values(row.cards || {})) {
      if (!card?.due) continue;
      const time = card.due instanceof Date ? card.due.getTime() : Date.parse(String(card.due));
      if (time <= at) scheduled.add(row.entryId);
      if (time > at && time < until) until = time;
    }
  }
  const count = scheduled.size ? getVocabularyReviewQueue(
    { vocabulary: vocabulary.filter(entry => scheduled.has(entry.id)), vocabularyStates }, { now, dueOnly: true },
  ).length : 0;
  byStates.set(vocabularyStates, { entries: VOCABULARY_CATALOG.entries, signature, from: at, until, count });
  return count;
}

export function getDueVocabularyReviewQueue(
  state: Partial<VocabularyStore>,
  filter: ReviewQueueFilter & { ignoreVocabularyStates?: boolean } = {},
) {
  const ignoreStates = Boolean(filter.ignoreVocabularyStates);
  const vocabulary = state.vocabulary || EMPTY_VOCABULARY;
  const vocabularyStates = ignoreStates ? EMPTY_STATES : (state.vocabularyStates || EMPTY_STATES);
  const vocabularyReviews = state.vocabularyReviews || EMPTY_REVIEWS;
  const vocabularyEvidence = state.vocabularyEvidence || EMPTY_EVIDENCE;
  const vocabularySessions = state.vocabularySessions || EMPTY_SESSIONS;
  const wordbookProgress = state.wordbookProgress || EMPTY_PROGRESS;

  const dueBucket = filter.now !== undefined
    ? (() => {
        const ms = new Date(filter.now).getTime();
        return Number.isFinite(ms) ? `ms:${ms}` : `raw:${String(filter.now)}`;
      })()
    : `sec:${Math.floor(Date.now() / 1000)}`;

  const filterKey = JSON.stringify([
    catalogVersionKey(state),
    filter.bookId ?? '',
    filter.unitId ?? '',
    filter.sourceType ?? '',
    filter.sourceId ?? '',
    filter.skill ?? '',
    filter.dimension ?? '',
    filter.mode ?? '',
    filter.modes ? filter.modes.join(',') : '',
    filter.entryId ?? '',
    filter.senseId ?? '',
    Boolean(filter.scheduledOnly),
    Boolean(filter.wrongOnly),
    ignoreStates,
    dueBucket,
  ]);
  const signature = sliceSignature(vocabulary, vocabularyStates, vocabularyReviews, vocabularyEvidence, vocabularySessions, wordbookProgress);

  const bucket = getSliceCacheMap<{ signature: string; value: ReviewCard[] }>(
    dueQueueCache,
    vocabulary,
    vocabularyStates,
    vocabularyReviews,
    vocabularyEvidence,
    vocabularySessions,
    wordbookProgress,
  );
  const cached = bucket.get(filterKey);
  if (cached && cached.signature === signature) return cached.value;

  const learned = getLearnedVocabularyIds(state, ignoreStates ? { ignoreVocabularyStates: true } : undefined);
  const effectiveState = ignoreStates ? { ...state, vocabularyStates: EMPTY_STATES } : state;
  const { ignoreVocabularyStates: _ignored, ...queueFilter } = filter;
  const result = getVocabularyReviewQueue(effectiveState, { ...queueFilter, dueOnly: true }).filter(card => learned.has(card.entryId));

  if (bucket.size >= 64) {
    const oldestKey = bucket.keys().next().value;
    if (oldestKey !== undefined) bucket.delete(oldestKey);
  }
  bucket.set(filterKey, { signature, value: result });
  return result;
}

export function getVocabularyPracticeResults(state: Partial<VocabularyStore>, since = 0, now = Date.now()) {
  return vocabularyLearningTimeline(state).filter(row => {
    const date = Date.parse(row.occurredAt || '');
    return (!since || date >= since) && (!Number.isFinite(date) || date <= now);
  });
}
