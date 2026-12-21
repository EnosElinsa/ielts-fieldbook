import type { VocabularyDimension, VocabularyEntry, VocabularyEvidence, VocabularyReview, VocabularyState, VocabularyStatus, VocabularyStore } from './types';

const dimensions: VocabularyDimension[] = ['meaning', 'listening', 'spelling', 'usage'];
export const VOCABULARY_FOUNDATION_DIMENSIONS = ['meaning', 'listening', 'spelling'] as const;
const dayMs = 86400000;
const EMPTY_VOCABULARY: VocabularyEntry[] = [];
const EMPTY_STATES: VocabularyState[] = [];
const EMPTY_EVIDENCE: VocabularyEvidence[] = [];
const EMPTY_REVIEWS: VocabularyReview[] = [];

const sliceVersions = new WeakMap<object, number>();

/** Track in-place array mutations performed by domain helpers so slice caches stay fresh. */
export function touchVocabularySlice(slice: unknown): void {
  if (slice && typeof slice === 'object') {
    sliceVersions.set(slice, (sliceVersions.get(slice) || 0) + 1);
  }
}

export function getVocabularySliceVersion(slice: unknown): number {
  return slice && typeof slice === 'object' ? (sliceVersions.get(slice) || 0) : 0;
}

export type VocabularyMastery = {
  automatic: VocabularyStatus; effective: VocabularyStatus; manual: boolean;
  dimensions: Record<VocabularyDimension, { spacedSuccesses: number; nextReviewAt?: string }>;
  productionSuccesses: number; missing: string[];
};

export type VocabularyMasteryIndex = {
  entriesById: Map<string, VocabularyEntry>;
  statesByEntryId: Map<string, VocabularyState[]>;
  statesByKey: Map<string, VocabularyState>;
  evidenceByKey: Map<string, VocabularyEvidence[]>;
  evidenceByEntryId: Map<string, VocabularyEvidence[]>;
  reviewsByKey: Map<string, VocabularyReview[]>;
  reviewsByEntryId: Map<string, VocabularyReview[]>;
  getMastery: (entryId: string, senseId?: string) => VocabularyMastery;
  getFailureCounts: (entryId: string, senseId?: string) => { evidenceFailures: number; reviewFailures: number };
};

/** Read old backups without changing their labels, scheduling or evidence. */
export function vocabularyStatusSource(state?: VocabularyState): 'automatic' | 'manual' {
  if (state?.statusSource === 'automatic' || state?.statusSource === 'manual') return state.statusSource;
  return state?.manualStatus && state.manualStatus !== 'new' ? 'manual' : 'automatic';
}

const STATUS_RANK: Record<VocabularyStatus, number> = {
  new: 0,
  unfamiliar: 1,
  unstable: 2,
  active: 3,
  familiar: 4,
  mastered: 5,
};

function parsedEligibleTime(event: VocabularyEvidence, timeCache?: Map<string, number>): number {
  if (event.result !== 'success') return NaN;
  const ok = event.mode === 'production'
    ? event.verification === 'assessed'
    : event.verification === 'objective' || event.verification === 'source-record' || event.verification === 'assessed';
  if (!ok) return NaN;
  const raw = event.occurredAt;
  if (!timeCache) return Date.parse(raw);
  let cached = timeCache.get(raw);
  if (cached === undefined) {
    cached = Date.parse(raw);
    if (timeCache.size < 4096) timeCache.set(raw, cached);
  }
  return cached;
}

type SpacedAcc = {
  n: number;
  t0: number;
  id0: string | undefined;
  t1: number;
  id1: string | undefined;
  times: number[] | null;
  seen: Set<string> | null;
};

function createSpacedAcc(): SpacedAcc {
  return { n: 0, t0: NaN, id0: undefined, t1: NaN, id1: undefined, times: null, seen: null };
}

function pushSpacedEvent(acc: SpacedAcc, event: VocabularyEvidence, timeCache?: Map<string, number>): void {
  const time = parsedEligibleTime(event, timeCache);
  if (!Number.isFinite(time)) return;
  const id = event.id;
  if (acc.n === 0) {
    acc.n = 1;
    acc.t0 = time;
    acc.id0 = id;
    return;
  }
  if (acc.n === 1) {
    if (id && id === acc.id0) return;
    acc.n = 2;
    acc.t1 = time;
    acc.id1 = id;
    return;
  }
  if (!acc.times) {
    acc.times = [acc.t0, acc.t1];
    if (acc.id0 || acc.id1 || id) {
      const seen = new Set<string>();
      if (acc.id0) seen.add(acc.id0);
      if (acc.id1) seen.add(acc.id1);
      acc.seen = seen;
    }
  }
  if (id) {
    if (!acc.seen) acc.seen = new Set<string>();
    if (acc.seen.has(id)) return;
    acc.seen.add(id);
  }
  acc.n += 1;
  acc.times.push(time);
}

function finishSpacedAcc(acc: SpacedAcc): number {
  if (acc.n <= 1) return acc.n;
  if (acc.n === 2) return Math.abs(acc.t1 - acc.t0) >= dayMs ? 2 : 1;
  const times = acc.times!;
  times.sort((a, b) => a - b);
  let count = 1;
  let last = times[0];
  for (let i = 1; i < times.length; i += 1) {
    if (times[i] - last >= dayMs) {
      count += 1;
      last = times[i];
    }
  }
  return count;
}

/** The last counted success, rather than a same-day repetition, starts the next spacing window. */
export function getVocabularySpacedProgress(events: VocabularyEvidence[]) {
  const seen = new Set<string>();
  const times: number[] = [];
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i];
    const time = parsedEligibleTime(event);
    if (!Number.isFinite(time)) continue;
    // Only a recorded identity proves two rows are the same event. Undated
    // summaries and answer/date coincidences cannot manufacture an identity.
    if (event.id) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
    }
    times.push(time);
  }
  times.sort((a, b) => a - b);
  let count = 0; let last = -Infinity;
  for (let i = 0; i < times.length; i += 1) {
    const time = times[i];
    if (time - last >= dayMs) { count += 1; last = time; }
  }
  return {count, ...(count ? {nextSuccessAt: new Date(last + dayMs).toISOString()} : {})};
}

/** Preserve unresolved legacy flags, but keep production recovery independent. */
export function hasVocabularyFoundationMistake(state?: VocabularyState): boolean {
  const wrong = state?.wrong;
  if (!wrong) return false;
  const modes = wrong.modes;
  if (modes) {
    if (
      modes.dictation?.active
      || modes.definition?.active
      || modes.cloze?.active
      || modes.synonym?.active
      || modes.distinction?.active
    ) {
      return true;
    }
    if (modes.production?.active) return false;
  }
  return Boolean(wrong.active);
}

const DIM_CAP = { meaning: 'Meaning', listening: 'Listening', spelling: 'Spelling' } as const;
const RECOVER_MSG = 'Recover active wrong-word reviews before advancing.';
const MISSING_MSG_TABLE: Record<'meaning' | 'listening' | 'spelling', { familiar: string[]; mastered: string[] }> = {
  meaning: {
    familiar: ['', 'Meaning: 1 more spaced successes for Familiar', 'Meaning: 2 more spaced successes for Familiar', 'Meaning: 3 more spaced successes for Familiar'],
    mastered: ['', 'Meaning: 1 more spaced successes for Mastered', 'Meaning: 2 more spaced successes for Mastered', 'Meaning: 3 more spaced successes for Mastered', 'Meaning: 4 more spaced successes for Mastered', 'Meaning: 5 more spaced successes for Mastered'],
  },
  listening: {
    familiar: ['', 'Listening: 1 more spaced successes for Familiar', 'Listening: 2 more spaced successes for Familiar', 'Listening: 3 more spaced successes for Familiar'],
    mastered: ['', 'Listening: 1 more spaced successes for Mastered', 'Listening: 2 more spaced successes for Mastered', 'Listening: 3 more spaced successes for Mastered', 'Listening: 4 more spaced successes for Mastered', 'Listening: 5 more spaced successes for Mastered'],
  },
  spelling: {
    familiar: ['', 'Spelling: 1 more spaced successes for Familiar', 'Spelling: 2 more spaced successes for Familiar', 'Spelling: 3 more spaced successes for Familiar'],
    mastered: ['', 'Spelling: 1 more spaced successes for Mastered', 'Spelling: 2 more spaced successes for Mastered', 'Spelling: 3 more spaced successes for Mastered', 'Spelling: 4 more spaced successes for Mastered', 'Spelling: 5 more spaced successes for Mastered'],
  },
};

function missingRequirements(status: VocabularyStatus, counts: VocabularyMastery['dimensions'], wrong: boolean) {
  const isMasteredTarget = status === 'familiar' || status === 'mastered';
  const target = isMasteredTarget ? 5 : 3;
  const label = isMasteredTarget ? 'Mastered' : 'Familiar';
  const missing: string[] = [];
  if (wrong) missing.push(RECOVER_MSG);
  for (let i = 0; i < VOCABULARY_FOUNDATION_DIMENSIONS.length; i += 1) {
    const dimension = VOCABULARY_FOUNDATION_DIMENSIONS[i];
    const remaining = target - counts[dimension].spacedSuccesses;
    if (remaining > 0) {
      const prebuilt = isMasteredTarget ? MISSING_MSG_TABLE[dimension].mastered[remaining] : MISSING_MSG_TABLE[dimension].familiar[remaining];
      missing.push(prebuilt || `${DIM_CAP[dimension]}: ${remaining} more spaced successes for ${label}`);
    }
  }
  return missing;
}

const scratchM = createSpacedAcc();
const scratchL = createSpacedAcc();
const scratchS = createSpacedAcc();
const scratchU = createSpacedAcc();
const scratchP = createSpacedAcc();

function resetSpacedAcc(acc: SpacedAcc): void {
  acc.n = 0;
  acc.t0 = NaN;
  acc.id0 = undefined;
  acc.t1 = NaN;
  acc.id1 = undefined;
  acc.times = null;
  acc.seen = null;
}

function buildSenseMastery(
  state: VocabularyState | undefined,
  entryEvidence: readonly VocabularyEvidence[],
  senseId: string,
  primarySenseId: string | undefined,
  timeCache?: Map<string, number>,
): VocabularyMastery {
  resetSpacedAcc(scratchM);
  resetSpacedAcc(scratchL);
  resetSpacedAcc(scratchS);
  resetSpacedAcc(scratchU);
  resetSpacedAcc(scratchP);
  let hasVerifiedFailure = false;

  for (let i = 0; i < entryEvidence.length; i += 1) {
    const event = entryEvidence[i];
    if (event.senseId !== senseId && (event.senseId || senseId !== primarySenseId)) continue;
    const dim = event.dimension;
    if (dim === 'meaning') pushSpacedEvent(scratchM, event, timeCache);
    else if (dim === 'listening') pushSpacedEvent(scratchL, event, timeCache);
    else if (dim === 'spelling') pushSpacedEvent(scratchS, event, timeCache);
    else if (dim === 'usage') {
      pushSpacedEvent(scratchU, event, timeCache);
      if (event.mode === 'production') pushSpacedEvent(scratchP, event, timeCache);
    }
    if (!hasVerifiedFailure && event.result === 'failure' && event.verification !== 'pending' && event.verification !== 'self-reported') {
      hasVerifiedFailure = true;
    }
  }

  const stateDims = state?.dimensions;
  const mCount = finishSpacedAcc(scratchM);
  const lCount = finishSpacedAcc(scratchL);
  const sCount = finishSpacedAcc(scratchS);
  const uCount = finishSpacedAcc(scratchU);

  const result: VocabularyMastery['dimensions'] = {
    meaning: stateDims?.meaning?.nextReviewAt
      ? { spacedSuccesses: mCount, nextReviewAt: stateDims.meaning.nextReviewAt }
      : { spacedSuccesses: mCount },
    listening: stateDims?.listening?.nextReviewAt
      ? { spacedSuccesses: lCount, nextReviewAt: stateDims.listening.nextReviewAt }
      : { spacedSuccesses: lCount },
    spelling: stateDims?.spelling?.nextReviewAt
      ? { spacedSuccesses: sCount, nextReviewAt: stateDims.spelling.nextReviewAt }
      : { spacedSuccesses: sCount },
    usage: stateDims?.usage?.nextReviewAt
      ? { spacedSuccesses: uCount, nextReviewAt: stateDims.usage.nextReviewAt }
      : { spacedSuccesses: uCount },
  };

  const productionSuccesses = finishSpacedAcc(scratchP);
  const wrong = hasVocabularyFoundationMistake(state);
  let automatic: VocabularyStatus = 'new';
  if (wrong) automatic = 'unstable';
  else if (mCount >= 5 && lCount >= 5 && sCount >= 5) automatic = 'mastered';
  else if (mCount >= 3 && lCount >= 3 && sCount >= 3) automatic = 'familiar';
  else if (uCount >= 2) automatic = 'active';
  else if (mCount > 0 || lCount > 0 || sCount > 0) automatic = 'unstable';
  else if (
    hasVerifiedFailure
    || (stateDims?.meaning?.failures || 0) > 0
    || (stateDims?.listening?.failures || 0) > 0
    || (stateDims?.spelling?.failures || 0) > 0
    || (stateDims?.usage?.failures || 0) > 0
  ) {
    automatic = 'unfamiliar';
  }
  const manual = vocabularyStatusSource(state) === 'manual';
  return {
    automatic,
    effective: manual ? state!.manualStatus : automatic,
    manual,
    dimensions: result,
    productionSuccesses,
    missing: missingRequirements(automatic, result, wrong),
  };
}

function findStateForSense(states: readonly VocabularyState[], senseId: string): VocabularyState | undefined {
  for (let i = 0; i < states.length; i += 1) {
    if (states[i].senseId === senseId) return states[i];
  }
  return undefined;
}

function hasPositiveDimensionMetric(state: VocabularyState): boolean {
  const dims = state.dimensions;
  if (!dims) return false;
  for (let i = 0; i < dimensions.length; i += 1) {
    const record = dims[dimensions[i]];
    if (!record) continue;
    if (record.successes > 0 || record.failures > 0 || record.partials > 0) return true;
  }
  return false;
}

function computeMasteryFromIndex(
  index: Omit<VocabularyMasteryIndex, 'getMastery' | 'getFailureCounts'>,
  entryId: string,
  senseId?: string,
  timeCache?: Map<string, number>,
): VocabularyMastery {
  const entry = index.entriesById.get(entryId);
  const primarySenseId = entry?.senses[0]?.id;
  const states = index.statesByEntryId.get(entryId) || EMPTY_STATES;
  const entryEvidence = index.evidenceByEntryId.get(entryId) || EMPTY_EVIDENCE;

  if (senseId) {
    return buildSenseMastery(findStateForSense(states, senseId), entryEvidence, senseId, primarySenseId, timeCache);
  }

  const entryReviews = index.reviewsByEntryId.get(entryId) || EMPTY_REVIEWS;

  let firstId: string | undefined;
  let hasFirst = false;
  let learnedSet: Set<string> | null = null;

  for (let i = 0; i < states.length; i += 1) {
    const state = states[i];
    if (
      state.reviewCount > 0
      || state.wrong?.active
      || vocabularyStatusSource(state) === 'manual'
      || hasPositiveDimensionMetric(state)
    ) {
      const id = state.senseId;
      if (!hasFirst) { hasFirst = true; firstId = id; }
      else if (learnedSet) learnedSet.add(id);
      else if (id !== firstId) learnedSet = new Set([firstId!, id]);
    }
  }
  for (let i = 0; i < entryEvidence.length; i += 1) {
    const event = entryEvidence[i];
    if (event.senseId || primarySenseId) {
      const id = event.senseId || primarySenseId!;
      if (!hasFirst) { hasFirst = true; firstId = id; }
      else if (learnedSet) learnedSet.add(id);
      else if (id !== firstId) learnedSet = new Set([firstId!, id]);
    }
  }
  for (let i = 0; i < entryReviews.length; i += 1) {
    const id = entryReviews[i].senseId;
    if (!hasFirst) { hasFirst = true; firstId = id; }
    else if (learnedSet) learnedSet.add(id);
    else if (id !== firstId) learnedSet = new Set([firstId!, id]);
  }

  if (!learnedSet) {
    const onlyId = hasFirst ? firstId! : (primarySenseId || states[0]?.senseId || '');
    const onlyState = states.length === 1 && states[0].senseId === onlyId ? states[0] : findStateForSense(states, onlyId);
    return buildSenseMastery(onlyState, entryEvidence, onlyId, primarySenseId, timeCache);
  }

  let lowestAuto: VocabularyStatus | null = null;
  let lowestEff: VocabularyStatus | null = null;
  let manual = false;
  let minM = Infinity; let nextM: string | undefined;
  let minL = Infinity; let nextL: string | undefined;
  let minS = Infinity; let nextS: string | undefined;
  let minU = Infinity; let nextU: string | undefined;
  let minProd = Infinity;

  for (const id of learnedSet) {
    const r = buildSenseMastery(findStateForSense(states, id), entryEvidence, id, primarySenseId, timeCache);
    if (lowestAuto === null || STATUS_RANK[r.automatic] < STATUS_RANK[lowestAuto]) lowestAuto = r.automatic;
    if (lowestEff === null || STATUS_RANK[r.effective] < STATUS_RANK[lowestEff]) lowestEff = r.effective;
    if (r.manual) manual = true;
    if (r.dimensions.meaning.spacedSuccesses < minM) minM = r.dimensions.meaning.spacedSuccesses;
    if (r.dimensions.listening.spacedSuccesses < minL) minL = r.dimensions.listening.spacedSuccesses;
    if (r.dimensions.spelling.spacedSuccesses < minS) minS = r.dimensions.spelling.spacedSuccesses;
    if (r.dimensions.usage.spacedSuccesses < minU) minU = r.dimensions.usage.spacedSuccesses;
    if (r.productionSuccesses < minProd) minProd = r.productionSuccesses;
    const nm = r.dimensions.meaning.nextReviewAt; if (nm && (!nextM || nm < nextM)) nextM = nm;
    const nl = r.dimensions.listening.nextReviewAt; if (nl && (!nextL || nl < nextL)) nextL = nl;
    const ns = r.dimensions.spelling.nextReviewAt; if (ns && (!nextS || ns < nextS)) nextS = ns;
    const nu = r.dimensions.usage.nextReviewAt; if (nu && (!nextU || nu < nextU)) nextU = nu;
  }

  let wrong = false;
  for (let i = 0; i < states.length; i += 1) {
    if (hasVocabularyFoundationMistake(states[i])) { wrong = true; break; }
  }
  const automatic: VocabularyStatus = wrong ? 'unstable' : (lowestAuto || 'new');
  const effective: VocabularyStatus = manual ? (lowestEff || automatic) : automatic;
  const counts: VocabularyMastery['dimensions'] = {
    meaning: nextM ? { spacedSuccesses: minM, nextReviewAt: nextM } : { spacedSuccesses: minM },
    listening: nextL ? { spacedSuccesses: minL, nextReviewAt: nextL } : { spacedSuccesses: minL },
    spelling: nextS ? { spacedSuccesses: minS, nextReviewAt: nextS } : { spacedSuccesses: minS },
    usage: nextU ? { spacedSuccesses: minU, nextReviewAt: nextU } : { spacedSuccesses: minU },
  };
  return {
    automatic,
    effective,
    manual,
    dimensions: counts,
    productionSuccesses: minProd,
    missing: missingRequirements(automatic, counts, wrong),
  };
}

type CachedIndexEntry = {
  signature: string;
  index: VocabularyMasteryIndex;
};

const masteryIndexCache = new WeakMap<
  readonly VocabularyEntry[],
  WeakMap<
    readonly VocabularyState[],
    WeakMap<
      readonly VocabularyEvidence[],
      WeakMap<readonly VocabularyReview[], CachedIndexEntry>
    >
  >
>();

function buildVocabularyMasteryIndex(
  vocabulary: readonly VocabularyEntry[],
  vocabularyStates: readonly VocabularyState[],
  vocabularyEvidence: readonly VocabularyEvidence[],
  vocabularyReviews: readonly VocabularyReview[],
): VocabularyMasteryIndex {
  const entriesById = new Map<string, VocabularyEntry>();
  for (let i = 0; i < vocabulary.length; i += 1) {
    const entry = vocabulary[i];
    if (!entriesById.has(entry.id)) entriesById.set(entry.id, entry);
  }

  const statesByEntryId = new Map<string, VocabularyState[]>();
  for (let i = 0; i < vocabularyStates.length; i += 1) {
    const state = vocabularyStates[i];
    let byEntry = statesByEntryId.get(state.entryId);
    if (!byEntry) {
      byEntry = [state];
      statesByEntryId.set(state.entryId, byEntry);
    } else {
      byEntry.push(state);
    }
  }

  const evidenceByEntryId = new Map<string, VocabularyEvidence[]>();
  for (let i = 0; i < vocabularyEvidence.length; i += 1) {
    const event = vocabularyEvidence[i];
    let byEntry = evidenceByEntryId.get(event.entryId);
    if (!byEntry) {
      byEntry = [event];
      evidenceByEntryId.set(event.entryId, byEntry);
    } else {
      byEntry.push(event);
    }
  }

  const reviewsByEntryId = new Map<string, VocabularyReview[]>();
  for (let i = 0; i < vocabularyReviews.length; i += 1) {
    const review = vocabularyReviews[i];
    let byEntry = reviewsByEntryId.get(review.entryId);
    if (!byEntry) {
      byEntry = [review];
      reviewsByEntryId.set(review.entryId, byEntry);
    } else {
      byEntry.push(review);
    }
  }

  let statesByKeyCache: Map<string, VocabularyState> | null = null;
  let evidenceByKeyCache: Map<string, VocabularyEvidence[]> | null = null;
  let reviewsByKeyCache: Map<string, VocabularyReview[]> | null = null;

  const entryMasteryCache = new Map<string, VocabularyMastery>();
  const senseMasteryCache = new Map<string, VocabularyMastery>();
  const timeCache = new Map<string, number>();

  const index: VocabularyMasteryIndex = {
    entriesById,
    statesByEntryId,
    get statesByKey() {
      if (!statesByKeyCache) {
        statesByKeyCache = new Map<string, VocabularyState>();
        for (let i = 0; i < vocabularyStates.length; i += 1) {
          const state = vocabularyStates[i];
          const key = `${state.entryId}\0${state.senseId}`;
          if (!statesByKeyCache.has(key)) statesByKeyCache.set(key, state);
        }
      }
      return statesByKeyCache;
    },
    get evidenceByKey() {
      if (!evidenceByKeyCache) {
        evidenceByKeyCache = new Map<string, VocabularyEvidence[]>();
        for (let i = 0; i < vocabularyEvidence.length; i += 1) {
          const event = vocabularyEvidence[i];
          const key = `${event.entryId}\0${event.senseId || ''}`;
          let byKey = evidenceByKeyCache.get(key);
          if (!byKey) {
            byKey = [event];
            evidenceByKeyCache.set(key, byKey);
          } else {
            byKey.push(event);
          }
        }
      }
      return evidenceByKeyCache;
    },
    evidenceByEntryId,
    get reviewsByKey() {
      if (!reviewsByKeyCache) {
        reviewsByKeyCache = new Map<string, VocabularyReview[]>();
        for (let i = 0; i < vocabularyReviews.length; i += 1) {
          const review = vocabularyReviews[i];
          const key = `${review.entryId}\0${review.senseId || ''}`;
          let byKey = reviewsByKeyCache.get(key);
          if (!byKey) {
            byKey = [review];
            reviewsByKeyCache.set(key, byKey);
          } else {
            byKey.push(review);
          }
        }
      }
      return reviewsByKeyCache;
    },
    reviewsByEntryId,
    getMastery(entryId: string, senseId?: string): VocabularyMastery {
      if (senseId === undefined) {
        let cached = entryMasteryCache.get(entryId);
        if (cached) return cached;
        cached = computeMasteryFromIndex(index, entryId, undefined, timeCache);
        entryMasteryCache.set(entryId, cached);
        return cached;
      }
      const cacheKey = `${entryId}\0${senseId}`;
      let cached = senseMasteryCache.get(cacheKey);
      if (cached) return cached;
      cached = computeMasteryFromIndex(index, entryId, senseId, timeCache);
      senseMasteryCache.set(cacheKey, cached);
      return cached;
    },
    getFailureCounts(entryId: string, senseId?: string) {
      return getVocabularyFailureCounts(vocabularyEvidence, vocabularyReviews, entryId, senseId);
    },
  };
  return index;
}

type FailureIndexEntry = {
  signature: string;
  getFailureCounts: (entryId: string, senseId?: string) => { evidenceFailures: number; reviewFailures: number };
};

const failureIndexCache = new WeakMap<
  readonly VocabularyEvidence[],
  WeakMap<readonly VocabularyReview[], FailureIndexEntry>
>();

function buildFailureIndex(
  vocabularyEvidence: readonly VocabularyEvidence[],
  vocabularyReviews: readonly VocabularyReview[],
): FailureIndexEntry['getFailureCounts'] {
  const evidenceByKey = new Map<string, Set<string>>();
  const evidenceByEntry = new Map<string, Set<string>>();
  for (let i = 0; i < vocabularyEvidence.length; i += 1) {
    const event = vocabularyEvidence[i];
    const entryId = event.entryId;
    if (!entryId || event.result !== 'failure') continue;
    const suffix = `:${event.dimension}`;
    const reviewKey = event.id
      ? (event.id.endsWith(suffix) ? event.id.slice(0, -suffix.length) : event.id)
      : `${event.sessionId || event.sourceId || ''}:${event.mode}:${event.occurredAt}`;

    let byEntry = evidenceByEntry.get(entryId);
    if (!byEntry) {
      byEntry = new Set<string>();
      evidenceByEntry.set(entryId, byEntry);
    }
    byEntry.add(reviewKey);

    const senseKey = `${entryId}\0${event.senseId || ''}`;
    let byKey = evidenceByKey.get(senseKey);
    if (!byKey) {
      byKey = new Set<string>();
      evidenceByKey.set(senseKey, byKey);
    }
    byKey.add(reviewKey);
  }

  const reviewsByKey = new Map<string, number>();
  const reviewsByEntry = new Map<string, number>();
  for (let i = 0; i < vocabularyReviews.length; i += 1) {
    const review = vocabularyReviews[i];
    if (!review.entryId || review.result !== 'failure') continue;
    reviewsByEntry.set(review.entryId, (reviewsByEntry.get(review.entryId) || 0) + 1);
    const key = `${review.entryId}\0${review.senseId || ''}`;
    reviewsByKey.set(key, (reviewsByKey.get(key) || 0) + 1);
  }

  return (entryId: string, senseId?: string) => {
    if (!entryId) return { evidenceFailures: 0, reviewFailures: 0 };
    let evidenceFailures: number;
    if (!senseId) {
      evidenceFailures = evidenceByEntry.get(entryId)?.size || 0;
    } else {
      const senseSet = evidenceByKey.get(`${entryId}\0${senseId}`);
      const untaggedSet = evidenceByKey.get(`${entryId}\0`);
      if (!untaggedSet) {
        evidenceFailures = senseSet ? senseSet.size : 0;
      } else if (!senseSet) {
        evidenceFailures = untaggedSet.size;
      } else {
        const merged = new Set<string>(senseSet);
        for (const key of untaggedSet) merged.add(key);
        evidenceFailures = merged.size;
      }
    }
    const reviewFailures = senseId
      ? (reviewsByKey.get(`${entryId}\0${senseId}`) || 0)
      : (reviewsByEntry.get(entryId) || 0);
    return { evidenceFailures, reviewFailures };
  };
}

/** Pre-index failure counts per (entryId, senseId) for O(1) leech checks across large snapshots. */
export function getVocabularyFailureCounts(
  vocabularyEvidence: readonly VocabularyEvidence[] | undefined,
  vocabularyReviews: readonly VocabularyReview[] | undefined,
  entryId: string,
  senseId?: string,
): { evidenceFailures: number; reviewFailures: number } {
  const evidence = vocabularyEvidence || EMPTY_EVIDENCE;
  const reviews = vocabularyReviews || EMPTY_REVIEWS;
  const signature = `${evidence.length}:${getVocabularySliceVersion(evidence)}|${reviews.length}:${getVocabularySliceVersion(reviews)}`;
  let byReviews = failureIndexCache.get(evidence);
  if (!byReviews) {
    byReviews = new WeakMap();
    failureIndexCache.set(evidence, byReviews);
  }
  let existing = byReviews.get(reviews);
  if (!existing || existing.signature !== signature) {
    existing = { signature, getFailureCounts: buildFailureIndex(evidence, reviews) };
    byReviews.set(reviews, existing);
  }
  return existing.getFailureCounts(entryId, senseId);
}

/** Build or reuse an O(V + S + E + R) mastery lookup index memoized on exact vocabulary slices. */
export function createVocabularyMasteryIndex(store: Partial<VocabularyStore> = {}): VocabularyMasteryIndex {
  const vocabulary = store?.vocabulary || EMPTY_VOCABULARY;
  const vocabularyStates = store?.vocabularyStates || EMPTY_STATES;
  const vocabularyEvidence = store?.vocabularyEvidence || EMPTY_EVIDENCE;
  const vocabularyReviews = store?.vocabularyReviews || EMPTY_REVIEWS;

  const signature = `${vocabulary.length}:${getVocabularySliceVersion(vocabulary)}|${vocabularyStates.length}:${getVocabularySliceVersion(vocabularyStates)}|${vocabularyEvidence.length}:${getVocabularySliceVersion(vocabularyEvidence)}|${vocabularyReviews.length}:${getVocabularySliceVersion(vocabularyReviews)}`;

  let byState = masteryIndexCache.get(vocabulary);
  if (!byState) {
    byState = new WeakMap();
    masteryIndexCache.set(vocabulary, byState);
  }
  let byEvidence = byState.get(vocabularyStates);
  if (!byEvidence) {
    byEvidence = new WeakMap();
    byState.set(vocabularyStates, byEvidence);
  }
  let byReviews = byEvidence.get(vocabularyEvidence);
  if (!byReviews) {
    byReviews = new WeakMap();
    byEvidence.set(vocabularyEvidence, byReviews);
  }
  const existing = byReviews.get(vocabularyReviews);
  if (existing && existing.signature === signature) return existing.index;

  const index = buildVocabularyMasteryIndex(vocabulary, vocabularyStates, vocabularyEvidence, vocabularyReviews);
  byReviews.set(vocabularyReviews, { signature, index });
  return index;
}

/** Account-local, per-sense mastery from dated, verified retrieval evidence. */
export function getVocabularyMastery(store: Partial<VocabularyStore>, entryId: string, senseId?: string): VocabularyMastery {
  const index = createVocabularyMasteryIndex(store);
  return computeMasteryFromIndex(index, entryId, senseId);
}

/** Canonical automatic status derived from a sense's dimension counters and active foundation mistakes. */
export function deriveAutomaticStatusFromState(state?: Partial<VocabularyState>): VocabularyStatus {
  if (!state) return 'new';
  const dims = state.dimensions;
  const spaced = (record?: { firstSuccessAt?: string; lastSuccessAt?: string }) =>
    Boolean(record?.firstSuccessAt && record?.lastSuccessAt && Date.parse(record.lastSuccessAt) - Date.parse(record.firstSuccessAt) >= dayMs);
  if (hasVocabularyFoundationMistake(state as VocabularyState)) return 'unstable';
  const foundation = VOCABULARY_FOUNDATION_DIMENSIONS.map(key => dims?.[key]);
  if (foundation.every(d => (d?.successes || 0) >= 5 && spaced(d))) return 'mastered';
  if (foundation.every(d => (d?.successes || 0) >= 3 && spaced(d))) return 'familiar';
  if ((dims?.usage?.successes || 0) >= 2) return 'active';
  if (foundation.some(d => (d?.successes || 0) > 0)) return 'unstable';
  if (foundation.some(d => (d?.failures || 0) > 0) || (dims?.usage?.failures || 0) > 0) return 'unfamiliar';
  return 'new';
}

export type ProductiveUseStatus = 'none' | 'building' | 'verified';

/** Orthogonal productive-use classification derived independently of foundation mastery. */
export function deriveProductiveUseStatus(
  state?: Partial<VocabularyState>,
  mastery?: VocabularyMastery,
): ProductiveUseStatus {
  const verifiedProd = state?.verifiedProduction?.successes || 0;
  const prodSpaced = mastery?.productionSuccesses || 0;
  const usageDim = state?.dimensions?.usage;
  const usageSpaced = mastery?.dimensions?.usage?.spacedSuccesses || 0;
  const usageStateSpaced = Boolean(
    usageDim?.firstSuccessAt
    && usageDim?.lastSuccessAt
    && Date.parse(usageDim.lastSuccessAt) - Date.parse(usageDim.firstSuccessAt) >= dayMs,
  );

  if (
    prodSpaced >= 2
    || verifiedProd >= 2
    || usageSpaced >= 5
    || ((usageDim?.successes || 0) >= 2 && usageStateSpaced)
  ) {
    return 'verified';
  }
  if (
    prodSpaced === 1
    || verifiedProd === 1
    || usageSpaced >= 1
    || (usageDim?.successes || 0) >= 1
    || (usageDim?.partials || 0) > 0
  ) {
    return 'building';
  }
  return 'none';
}
