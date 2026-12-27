import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import type { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { accountId } from '../../storage/remote';
import { loadReleasedVocabularyTeaching } from '../../storage/vocabularyCatalog';
import { getVocabularyReviewQueue, type ReviewCard, type ReviewQueueFilter, type VocabularyEntry, type VocabularyMode, type VocabularyState } from '../../domain/vocabulary';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { resolveVocabularyLearningContext } from '../../domain/vocabulary/context';
import { buildLearningBatch, type LearningBatch } from '../../domain/vocabulary/learningBatch';
import { boundVocabularyAssessment } from '../../domain/vocabulary/plannedAssessment';
import { normalizeVocabularyPreferences, type VocabularyPracticeMode } from '../../domain/vocabulary/preferences';
import { getLearnedVocabularyIds } from '../../domain/vocabulary/progress';
import { isVocabularyPracticeReference } from '../../domain/vocabulary/readiness';
import { oneQuestionPerWord, orderReviewCards } from '../../domain/vocabulary/reviewOrder';
import { vocabularyReviewTeaching } from '../../domain/vocabulary/reviewTeaching';
import { availableUnitPracticeModes, buildUnitPracticeQueue } from '../../domain/vocabulary/selection';
import type { VocabularyPracticeSession } from '../../domain/vocabulary/session';
import { MODES } from './practicePresentation';
import { useVocabularyReturn } from './VocabularyRouteLink';
import { useVocabularySearchParams } from './vocabularyNavigation';

export function usePracticeQueueSelection({
  fb,
  hasSession,
  hasResults,
  sessionRef,
  localDraftsReady,
  onModeChanged,
}: {
  fb: ReturnType<typeof useCoreFieldbook>;
  hasSession: boolean;
  hasResults: boolean;
  sessionRef: MutableRefObject<VocabularyPracticeSession | null>;
  localDraftsReady: boolean;
  onModeChanged: () => void;
}) {
  const {
    state: fbState,
    loadVocabularyCatalog,
    ensureAccountModule,
    vocabularyCatalogRevision,
  } = fb;
  const {
    plans: statePlans,
    vocabulary: stateVocabulary,
    vocabularyStates: stateVocabularyStates,
    settings: stateSettings,
  } = fbState;
  const [params, setParams] = useVocabularySearchParams();
  const requestedPlan = (
    statePlans as { id: string; status: string; skipReason?: string }[] | undefined
  )?.find((plan) => plan.id === params.get('planId'));
  const noLongerDue =
    requestedPlan?.status === 'skipped' && requestedPlan?.skipReason === 'no-longer-due';
  const planId = params.get('planId');
  // Answer edits do not change the account task. Keep its frozen identities stable
  // so typing cannot invalidate the (potentially large) review queue.
  const boundVocabularyPlan = useMemo(
    () => boundVocabularyAssessment({ plans: statePlans }, planId),
    [statePlans, planId],
  );
  const plannedReview =
    boundVocabularyPlan?.target.mode !== 'learning-batch'
      ? boundVocabularyPlan?.target.cards
      : undefined;
  const plannedEntryIds = plannedReview
    ? JSON.stringify([...new Set(plannedReview.map((ref) => ref.entryId))])
    : '';
  const boundAssessmentMode = boundVocabularyPlan?.target?.assessmentMode as
    | VocabularyPracticeMode
    | undefined;
  const location = useLocation();
  const { sessionId: historySessionId } = useParams();
  const navigate = useNavigate();
  const legacyStudy =
    !plannedReview &&
    location.pathname === '/vocabulary/review' &&
    Boolean(
      params.get('bookId') &&
        params.get('unitId') &&
        params.get('dueOnly') === 'false' &&
        params.get('wrongOnly') !== 'true' &&
        !['entryId', 'senseId', 'sourceType', 'sourceId', 'dimension', 'skill'].some((key) =>
          params.has(key),
        ),
    );
  const study = boundVocabularyPlan
    ? boundVocabularyPlan.target.mode === 'learning-batch'
    : location.pathname === '/vocabulary/study' || legacyStudy;
  const back = useVocabularyReturn(
    historySessionId
      ? '/vocabulary/history'
      : study && params.get('bookId') && params.get('unitId')
        ? `/vocabulary/wordbooks/${encodeURIComponent(params.get('bookId')!)}/groups/${encodeURIComponent(params.get('unitId')!)}/words`
        : '/vocabulary',
  );
  const [preferences, setPreferences] = useState(() =>
    normalizeVocabularyPreferences(fb.state.settings?.vocabulary),
  );
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const [mode, setMode] = useState<VocabularyPracticeMode>(
    () =>
      boundAssessmentMode ||
      (MODES.some((item) => item.value === params.get('mode'))
        ? (params.get('mode') as VocabularyPracticeMode)
        : study
          ? 'dictation'
          : normalizeVocabularyPreferences(fb.state.settings?.vocabulary).mode),
  );
  const [bookId, setBook] = useState(
    boundVocabularyPlan?.target.bookId || params.get('bookId') || 'all',
  );
  const [unitId, setUnit] = useState(
    boundVocabularyPlan?.target.unitId || params.get('unitId') || 'all',
  );
  const [sourceType, setSource] = useState(params.get('sourceType') || 'all');
  const [skill, setSkill] = useState(params.get('skill') || 'all');
  const [dimension, setDimension] = useState(params.get('dimension') || 'all');
  const earlyReview = params.get('early') === '1' && !study && !plannedReview;
  const [dueOnly, setDue] = useState(params.get('dueOnly') !== 'false' && !earlyReview);
  const [wrongOnly, setWrong] = useState(params.get('wrongOnly') === 'true');
  const [customCardIds, setCustomCardIds] = useState<string[] | null>(null);
  const [modeRecovery, setModeRecovery] = useState<{
    owner: string | null;
    bookId: string;
    unitId: string;
    message: string;
  } | null>(null);
  const modeRecoveryNotice =
    modeRecovery?.owner === accountId() &&
    modeRecovery?.bookId === bookId &&
    modeRecovery?.unitId === unitId
      ? modeRecovery.message
      : '';
  const [catalogStatus, setCatalogStatus] = useState<{
    bookId: string;
    key: string;
    status: 'loading' | 'ready' | 'error';
  }>({ bookId: '', key: '', status: 'loading' });
  const [catalogRetry, setCatalogRetry] = useState(0);

  const boundBookId = boundVocabularyPlan?.target.bookId;
  const boundUnitId = boundVocabularyPlan?.target.unitId;
  useEffect(() => {
    if (legacyStudy && location.pathname !== '/vocabulary/study') {
      navigate(`/vocabulary/study?${params}`, { replace: true, state: location.state });
    }
  }, [legacyStudy, location.pathname, location.state, navigate, params]);
  useEffect(() => {
    if (sessionRef.current) return;
    setBook(boundBookId || params.get('bookId') || 'all');
    setUnit(boundUnitId || params.get('unitId') || 'all');
    setSource(params.get('sourceType') || 'all');
    setSkill(params.get('skill') || 'all');
    setDimension(params.get('dimension') || 'all');
    setDue(params.get('dueOnly') !== 'false' && params.get('early') !== '1');
    setWrong(params.get('wrongOnly') === 'true');
    if (boundAssessmentMode) setMode(boundAssessmentMode);
    else if (params.get('mode') && MODES.some((item) => item.value === params.get('mode'))) {
      setMode(params.get('mode') as VocabularyPracticeMode);
    }
  }, [location.pathname, params, hasSession, boundAssessmentMode, boundBookId, boundUnitId, sessionRef]);

  const catalogAccount = accountId();
  const [reviewClock, setReviewClock] = useState(0);
  const ordinaryReview =
    !plannedReview &&
    !study &&
    !params.has('entryId') &&
    !params.has('planId') &&
    !params.has('sessionId') &&
    !historySessionId;
  const evidenceScoped = ordinaryReview && (dueOnly || wrongOnly);
  const reviewTeaching = useMemo(() => {
    void reviewClock;
    return ordinaryReview
      ? vocabularyReviewTeaching(
          { vocabulary: stateVocabulary, vocabularyStates: stateVocabularyStates },
          mode === 'audio' ? 'dictation' : mode,
          dueOnly,
          wrongOnly,
        )
      : null;
  }, [ordinaryReview, stateVocabulary, stateVocabularyStates, mode, dueOnly, wrongOnly, reviewClock]);
  const reviewEntryIds = reviewTeaching ? JSON.stringify(reviewTeaching.entryIds) : '';
  const hasPlannedReview = Boolean(plannedReview);
  const targetBook = hasPlannedReview ? '' : bookId === 'all' ? '' : bookId;
  const targetUnit = hasPlannedReview ? undefined : unitId === 'all' ? undefined : unitId;
  const targetEntry = hasPlannedReview ? null : params.get('entryId');
  const catalogPreparationKey = JSON.stringify([
    catalogAccount,
    hasPlannedReview ? '' : bookId,
    hasPlannedReview ? '' : unitId,
    targetEntry,
    catalogRetry,
    reviewEntryIds,
    plannedEntryIds,
  ]);
  useEffect(() => {
    if (!evidenceScoped || hasSession || hasResults) return;
    const refresh = () => setReviewClock((value) => value + 1);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    const next = reviewTeaching?.nextChangeAt;
    const timer =
      next === null || next === undefined
        ? undefined
        : window.setTimeout(refresh, Math.max(1, Math.min(next - Date.now() + 25, 3600000)));
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [evidenceScoped, hasSession, hasResults, reviewTeaching?.nextChangeAt, reviewClock, catalogAccount]);
  useEffect(() => {
    if (sessionRef.current) return;
    let active = true;
    setCatalogStatus({ bookId: targetBook, key: catalogPreparationKey, status: 'loading' });
    const options = plannedEntryIds
      ? { entryIds: JSON.parse(plannedEntryIds) as string[], ...(catalogRetry ? { force: true } : {}) }
      : targetUnit || targetEntry || catalogRetry
        ? {
            ...(targetUnit ? { unitId: targetUnit } : {}),
            ...(targetEntry ? { entryIds: [targetEntry] } : {}),
            ...(catalogRetry ? { force: true } : {}),
          }
        : undefined;
    const teachingIds = reviewEntryIds ? (JSON.parse(reviewEntryIds) as string[]) : [];
    Promise.all([
      options
        ? loadVocabularyCatalog?.(targetBook || undefined, options)
        : loadVocabularyCatalog?.(targetBook || undefined),
      teachingIds.length && typeof ensureAccountModule === 'function'
        ? ensureAccountModule('vocabularyCore', {
            entryIds: teachingIds,
            ...(catalogRetry ? { force: true } : {}),
          })
        : teachingIds.length && typeof loadVocabularyCatalog === 'function'
          ? loadReleasedVocabularyTeaching({
              entryIds: teachingIds,
              allowMissingEntryIds: true,
              force: catalogRetry > 0,
            })
          : Promise.resolve(),
    ])
      .then(([result]) => {
        if (active && catalogAccount === accountId()) {
          setCatalogStatus({
            bookId: targetBook,
            key: catalogPreparationKey,
            status: result === false ? 'error' : 'ready',
          });
        }
      })
      .catch(() => {
        if (active && catalogAccount === accountId()) {
          setCatalogStatus({ bookId: targetBook, key: catalogPreparationKey, status: 'error' });
        }
      });
    return () => {
      active = false;
    };
  }, [
    catalogPreparationKey,
    catalogAccount,
    targetBook,
    targetUnit,
    targetEntry,
    catalogRetry,
    plannedEntryIds,
    reviewEntryIds,
    loadVocabularyCatalog,
    ensureAccountModule,
    sessionRef,
  ]);

  const vocabularySettings = stateSettings?.vocabulary;
  useEffect(() => {
    if (!hasSession) {
      setPreferences(normalizeVocabularyPreferences(vocabularySettings));
    }
  }, [vocabularySettings, hasSession]);

  const filterEntryId = params.get('entryId') || undefined;
  const filterSenseId = params.get('senseId') || undefined;
  const filterSourceId = params.get('sourceId') || undefined;
  const filterScheduledOnly = params.get('scheduledOnly') === 'true';
  const filter = useMemo(
    () =>
      ({
        ...(filterEntryId ? { entryId: filterEntryId } : {}),
        ...(filterSenseId ? { senseId: filterSenseId } : {}),
        ...(bookId !== 'all' ? { bookId } : {}),
        ...(unitId !== 'all' ? { unitId } : {}),
        ...(sourceType !== 'all' ? { sourceType } : {}),
        ...(filterSourceId ? { sourceId: filterSourceId } : {}),
        ...(skill !== 'all' ? { skill } : {}),
        ...(dimension !== 'all' && mode !== 'audio' ? { dimension } : {}),
        mode: mode === 'audio' ? 'dictation' : mode,
        dueOnly,
        ...(dueOnly && filterScheduledOnly ? { scheduledOnly: true } : {}),
      }) as ReviewQueueFilter,
    [
      filterEntryId,
      filterSenseId,
      bookId,
      unitId,
      sourceType,
      filterSourceId,
      skill,
      dimension,
      mode,
      dueOnly,
      filterScheduledOnly,
    ],
  );
  const explicitEntry = Boolean(filterEntryId);
  const fromDefaultLesson = params.get('lesson') === 'default' && !filter.bookId && !filter.unitId && !params.has('planId');
  const explicitVocabulary = useMemo(() => {
    void catalogStatus;
    void vocabularyCatalogRevision;
    if (!filter.entryId) return undefined;
    const raw =
      ((stateVocabulary as VocabularyEntry[]) || []).find((entry) => entry.id === filter.entryId) ||
      (VOCABULARY_CATALOG.entries as unknown as VocabularyEntry[]).find(
        (entry) => entry.id === filter.entryId,
      );
    if (raw && fromDefaultLesson && filter.senseId) {
      const lesson = resolveVocabularyLearningContext(raw);
      if (lesson.sense?.id === filter.senseId) return lesson.entry;
    }
    const member =
      raw &&
      filter.bookId &&
      filter.unitId &&
      VOCABULARY_CATALOG.memberships.some(
        (item) =>
          item.entryId === raw.id && item.bookId === filter.bookId && item.unitId === filter.unitId,
      );
    return raw &&
      member &&
      !raw.sources.some((source) => source.bookId === filter.bookId && source.unitId === filter.unitId)
      ? {
          ...raw,
          sources: [
            ...raw.sources,
            {
              type: 'wordbook' as const,
              id: `${filter.bookId}:${filter.unitId}:${raw.id}`,
              bookId: filter.bookId,
              unitId: filter.unitId,
            },
          ],
        }
      : raw;
  }, [stateVocabulary, filter.entryId, filter.bookId, filter.unitId, filter.senseId, fromDefaultLesson, catalogStatus, vocabularyCatalogRevision]);

  // A mode or schedule can have no cards even though the selected meaning exists.
  const focusedPractice = useMemo(() => {
    void vocabularyCatalogRevision;
    if (study || !explicitVocabulary) return null;
    const scope = {
      entryId: explicitVocabulary.id,
      senseId: filter.senseId,
      bookId: filter.bookId,
      unitId: filter.unitId,
    };
    const resolved = resolveVocabularyLearningContext(explicitVocabulary, scope);
    const sense = resolved.sense;
    const modes = sense
      ? getVocabularyReviewQueue({ vocabulary: [explicitVocabulary] }, {
          ...scope,
          senseId: sense.id,
          dueOnly: false,
        }).map((card) => card.mode)
      : [];
    return {
      entry: resolved.entry,
      sense,
      modes,
      reference: Boolean(sense && isVocabularyPracticeReference(explicitVocabulary.id, sense)),
    };
  }, [study, explicitVocabulary, filter.senseId, filter.bookId, filter.unitId, vocabularyCatalogRevision]);

  const unitQueue = useMemo(() => {
    void catalogStatus;
    return study && !hasSession && !hasResults
      ? buildUnitPracticeQueue(fbState, bookId, unitId, mode)
      : null;
  }, [study, hasSession, hasResults, fbState, bookId, unitId, mode, catalogStatus]);
  const batchRequest = study && (params.has('batch') || boundVocabularyPlan?.target.mode === 'learning-batch');
  const boundBatchIndex = boundVocabularyPlan?.target.batchIndex;
  const boundBatchSize = boundVocabularyPlan?.target.batchSize;
  const boundBatchCards =
    boundVocabularyPlan?.target.mode === 'learning-batch' ? boundVocabularyPlan.target.cards : undefined;
  const paramBatch = params.get('batch');
  const paramBatchSize = params.get('batchSize');
  const paramBatchCards = params.get('batchCards');
  const learningBatch = useMemo((): { batch: LearningBatch | null; error: string } => {
    void catalogStatus;
    if (!batchRequest || hasSession || hasResults) return { batch: null, error: '' };
    try {
      return {
        batch: buildLearningBatch(
          fbState,
          bookId,
          unitId,
          Number(boundBatchIndex ?? paramBatch),
          Number(boundBatchSize ?? paramBatchSize ?? 10),
          mode,
          boundBatchCards ??
            (paramBatchCards
              ? (JSON.parse(paramBatchCards) as { entryId: string; senseId: string }[])
              : undefined),
        ),
        error: '',
      };
    } catch {
      return {
        batch: null,
        error: 'This learning batch is unavailable. Reload its group or return to learning.',
      };
    }
  }, [
    batchRequest,
    hasSession,
    hasResults,
    fbState,
    bookId,
    unitId,
    mode,
    catalogStatus,
    boundBatchIndex,
    boundBatchSize,
    boundBatchCards,
    paramBatch,
    paramBatchSize,
    paramBatchCards,
  ]);

  const hasPlanId = params.has('planId');
  const availableQueue = useMemo(() => {
    void catalogStatus;
    void reviewClock;
    if (hasSession || hasResults) return [];
    if (hasPlanId && !boundVocabularyPlan) return [];
    if (plannedReview) {
      const wanted = new Set(plannedReview.map((ref) => ref.entryId));
      const vocabulary = [
        ...new Map(
          [
            ...(VOCABULARY_CATALOG.entries as unknown as VocabularyEntry[]),
            ...(fbState.vocabulary || []),
          ]
            .filter((entry) => wanted.has(entry.id))
            .map((entry) => [entry.id, entry]),
        ).values(),
      ];
      const available = getVocabularyReviewQueue(
        { ...fbState, vocabulary },
        { mode: boundAssessmentMode as VocabularyMode, dueOnly: false },
      );
      return plannedReview
        .map((ref) =>
          available.find((card) => card.entryId === ref.entryId && card.senseId === ref.senseId),
        )
        .filter((card): card is ReviewCard => Boolean(card));
    }
    if (batchRequest) return learningBatch.batch?.cards || [];
    if (unitQueue) return unitQueue.cards;
    const learned = getLearnedVocabularyIds(fbState);
    const explicit = Boolean(filter.entryId);
    const wantedTeaching = reviewEntryIds ? new Set<string>(JSON.parse(reviewEntryIds) as string[]) : null;
    const queueState =
      explicit && explicitVocabulary
        ? { ...fbState, vocabulary: [explicitVocabulary] }
        : wantedTeaching
          ? {
              ...fbState,
              vocabulary: ((fbState.vocabulary as VocabularyEntry[]) || []).filter((entry) =>
                wantedTeaching.has(entry.id),
              ),
            }
          : fbState;
    let available = getVocabularyReviewQueue(queueState, filter).filter(
      (card) =>
        (explicit || (!dueOnly && !wrongOnly) || Boolean(filter.sourceId) || learned.has(card.entryId)) &&
        (!wrongOnly ||
          ((fbState.vocabularyStates as VocabularyState[]) || []).some(
            (item) =>
              item.entryId === card.entryId &&
              item.senseId === card.senseId &&
              item.wrong?.active &&
              Boolean(item.wrong.modes?.[card.mode]?.active),
          )),
    );
    if (earlyReview && !wrongOnly) {
      available = available
        .filter((card) => Boolean(card.scheduledDueAt) && (learned.has(card.entryId) || Boolean(card.scheduledDueAt)))
        .sort(
          (a, b) =>
            (a.scheduledDueAt || a.dueAt).localeCompare(b.scheduledDueAt || b.dueAt) ||
            a.id.localeCompare(b.id),
        );
    } else if (preferences.order === 'source') {
      available = orderReviewCards(available, fbState, filter);
    }
    if ((mode === 'audio' || mode === 'dictation') && (dueOnly || wrongOnly)) {
      available = oneQuestionPerWord(available);
    }
    return available;
  }, [
    hasSession,
    hasResults,
    hasPlanId,
    fbState,
    filter,
    dueOnly,
    earlyReview,
    wrongOnly,
    mode,
    preferences.order,
    unitQueue,
    catalogStatus,
    batchRequest,
    learningBatch,
    plannedReview,
    explicitVocabulary,
    boundAssessmentMode,
    boundVocabularyPlan,
    reviewEntryIds,
    reviewClock,
  ]);
  const queue = useMemo(() => {
    if (!study && !plannedReview && !dueOnly && !wrongOnly && customCardIds !== null) {
      return availableQueue.filter((card) => customCardIds.includes(card.id));
    }
    return !study && !plannedReview && ['audio', 'dictation'].includes(mode)
      ? oneQuestionPerWord(availableQueue)
      : availableQueue;
  }, [availableQueue, study, plannedReview, dueOnly, wrongOnly, customCardIds, mode]);

  useEffect(() => setCustomCardIds(null), [bookId, unitId, mode, dueOnly, wrongOnly]);

  const rawCatalogBooks = VOCABULARY_CATALOG.books;
  const rawCatalogUnits = VOCABULARY_CATALOG.units;
  const catalogBooks = useMemo(() => rawCatalogBooks || [], [rawCatalogBooks]);
  const catalogUnits = useMemo(() => rawCatalogUnits || [], [rawCatalogUnits]);
  const catalogMemberships = VOCABULARY_CATALOG.memberships || [];
  const books = catalogBooks;
  const { units, selectedUnit, selectedBook, chapter, leafUnits } = useMemo(() => {
    void catalogStatus;
    void vocabularyCatalogRevision;
    const scopedUnits = catalogUnits.filter((unit) => bookId === 'all' || unit.bookId === bookId);
    const parentIds = new Set<string>();
    for (const unit of scopedUnits) if (unit.parentId) parentIds.add(unit.parentId);
    const foundUnit = scopedUnits.find((unit) => unit.id === unitId);
    return {
      units: scopedUnits,
      selectedUnit: foundUnit,
      selectedBook: catalogBooks.find((book) => book.id === bookId),
      chapter: foundUnit?.parentId
        ? scopedUnits.find((unit) => unit.id === foundUnit.parentId)
        : undefined,
      leafUnits: scopedUnits.filter((unit) => unit.kind !== 'chapter' && !parentIds.has(unit.id)),
    };
  }, [catalogBooks, catalogUnits, bookId, unitId, catalogStatus, vocabularyCatalogRevision]);

  const catalogReady = catalogStatus.key === catalogPreparationKey && catalogStatus.status === 'ready';
  const modeNotice =
    modeRecoveryNotice ||
    (earlyReview && !wrongOnly && catalogReady && localDraftsReady
      ? 'Early review · Practicing soonest-due learned cards ahead of schedule.'
      : '');
  const studyReady =
    (!params.has('planId') || Boolean(boundVocabularyPlan)) &&
    (!boundAssessmentMode || mode === boundAssessmentMode) &&
    (!study
      ? catalogReady &&
        (!plannedReview || (plannedReview.length > 0 && plannedReview.length === queue.length))
      : catalogReady &&
        Boolean(selectedUnit && leafUnits.includes(selectedUnit)) &&
        Boolean(unitQueue?.complete) &&
        (!batchRequest ||
          Boolean(
            learningBatch.batch &&
              (!boundAssessmentMode || learningBatch.batch.mode === boundAssessmentMode),
          )));
  const groupModes = useMemo(
    () =>
      study && !hasSession && !hasResults && catalogReady && selectedUnit
        ? availableUnitPracticeModes(fbState, bookId, unitId)
        : null,
    [study, hasSession, hasResults, catalogReady, selectedUnit, fbState, bookId, unitId],
  );
  useEffect(() => {
    if (
      boundAssessmentMode ||
      batchRequest ||
      hasSession ||
      hasResults ||
      !groupModes?.length ||
      groupModes.some((item) => item.value === mode)
    ) {
      return;
    }
    const fallback = groupModes[0];
    setModeRecovery({
      owner: accountId(),
      bookId,
      unitId,
      message: `${MODES.find((item) => item.value === mode)?.label} has no tasks in this group. Showing ${fallback.label}.`,
    });
    setMode(fallback.value);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set('mode', fallback.value);
        return next;
      },
      { replace: true, state: location.state },
    );
  }, [boundAssessmentMode, batchRequest, groupModes, mode, hasSession, hasResults, bookId, unitId, setParams, location.state]);
  useEffect(() => {
    if (
      boundAssessmentMode ||
      !batchRequest ||
      !learningBatch.batch ||
      hasSession ||
      hasResults ||
      mode === learningBatch.batch.mode
    ) {
      return;
    }
    const batchMode = learningBatch.batch.mode;
    setMode(batchMode);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set('mode', batchMode);
        return next;
      },
      { replace: true, state: location.state },
    );
  }, [boundAssessmentMode, batchRequest, learningBatch, mode, hasSession, hasResults, setParams, location.state]);

  function changeFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (key !== 'mode') {
      for (const name of ['batch', 'batchCards', 'batchSize', 'planId', 'resume']) next.delete(name);
    }
    next.set(key, value);
    if (key === 'bookId') next.delete('unitId');
    setParams(next, { replace: true, state: location.state });
  }
  function setReviewPreset(value: string) {
    setDue(value === 'due');
    setWrong(value === 'wrong');
    const next = new URLSearchParams(params);
    next.delete('early');
    next.set('dueOnly', String(value === 'due'));
    next.set('wrongOnly', String(value === 'wrong'));
    next.delete('unitId');
    setParams(next, { replace: true, state: location.state });
  }
  function changeMode(value: string) {
    if (boundAssessmentMode && value !== boundAssessmentMode) return;
    setModeRecovery(null);
    setMode(value as VocabularyPracticeMode);
    changeFilter('mode', value);
    onModeChanged();
  }
  function retryCatalog() {
    setCatalogRetry((value) => value + 1);
  }

  const planFailure = noLongerDue
    ? ('no-longer-due' as const)
    : params.has('planId') && !boundVocabularyPlan
      ? ('stale-target' as const)
      : plannedReview && catalogStatus.status === 'error'
        ? ('resource-error' as const)
        : plannedReview && catalogReady && queue.length !== plannedReview.length
          ? ('stale-target' as const)
          : undefined;

  return {
    params,
    setParams,
    location,
    historySessionId,
    navigate,
    planId,
    boundVocabularyPlan,
    plannedReview,
    boundAssessmentMode,
    study,
    back,
    earlyReview,
    preferences,
    setPreferences,
    preferencesRef,
    mode,
    setMode,
    bookId,
    setBook,
    unitId,
    setUnit,
    sourceType,
    setSource,
    skill,
    setSkill,
    dimension,
    setDimension,
    dueOnly,
    setDue,
    wrongOnly,
    setWrong,
    customCardIds,
    setCustomCardIds,
    catalogStatus,
    catalogUnits,
    catalogMemberships,
    filter,
    explicitEntry,
    focusedPractice,
    unitQueue,
    batchRequest,
    learningBatch,
    availableQueue,
    queue,
    books,
    units,
    selectedUnit,
    selectedBook,
    chapter,
    catalogReady,
    leafUnits,
    studyReady,
    groupModes,
    modeNotice,
    planFailure,
    changeFilter,
    setReviewPreset,
    changeMode,
    retryCatalog,
  };
}
