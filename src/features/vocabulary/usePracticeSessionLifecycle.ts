import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { accountId } from '../../storage/remote';
import { readVocabularyDraft } from '../../storage/vocabularyDrafts';
import type { useVocabularyLocalDrafts } from './useVocabularyLocalDrafts';
import type {
  ReviewCard,
  ReviewQueueFilter,
  VocabularyEntry,
  VocabularyMode,
  VocabularyResult,
} from '../../domain/vocabulary';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { buildLearningBatch } from '../../domain/vocabulary/learningBatch';
import {
  normalizeVocabularyPreferences,
  type VocabularyPreferences,
} from '../../domain/vocabulary/preferences';
import { vocabularyGroupProgress } from '../../domain/vocabulary/progress';
import { orderReviewCards } from '../../domain/vocabulary/reviewOrder';
import { resolveVocabularyRetry } from '../../domain/vocabulary/retry';
import {
  buildVocabularySessionCommit,
  createVocabularySession,
  updateVocabularySessionAnswer,
  type VocabularyPracticeSession,
  type VocabularySessionSelection,
} from '../../domain/vocabulary/session';
import { evaluateVocabularySessionAnswer } from '../../domain/vocabulary/sessionEvaluation';
import { historicalCatalogRequests } from '../../domain/vocabulary/sessionHydration';
import { presentVocabularySession } from '../../domain/vocabulary/sessionPresentation';
import type { VocabularySubmissionOutcome } from '../../domain/vocabulary/submissionOutcome';
import { type PracticeNavigationRequest, usePracticeNavigationGuard } from '../../lib/practiceNavigation';
import { practiceKeyboard } from './practiceKeyboard';
import { vocabularyForwardState } from './VocabularyRouteLink';
import { vocabularyResultUrl } from './vocabularyNavigation';
import type { usePracticeQueueSelection } from './usePracticeQueueSelection';
import type { usePracticeAudioLoop } from './usePracticeAudioLoop';

type Session = VocabularyPracticeSession;
type Prepared = ReturnType<typeof buildVocabularySessionCommit>;
type SessionLog = Prepared['sessionRecord'];

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

// A new question can replace its trigger before the frame runs. Let a later
// focus choice (including the settings button or a dialog) take precedence.
function deferAnswerFocus(focus: () => void) {
  const previous = document.activeElement;
  requestAnimationFrame(() => {
    if (document.activeElement === previous || document.activeElement === document.body) focus();
  });
}

export function usePracticeSessionLifecycle({
  fb,
  owned,
  owner,
  mounted,
  session,
  setSession,
  sessionRef,
  cards,
  setCards,
  cardsRef,
  results,
  setResults,
  resultsRef,
  localDrafts,
  localDraftsRef,
  queueSelection,
  audioLoop,
}: {
  fb: ReturnType<typeof useCoreFieldbook>;
  owned: () => boolean;
  owner: MutableRefObject<string | null>;
  mounted: MutableRefObject<boolean>;
  session: Session | null;
  setSession: Dispatch<SetStateAction<Session | null>>;
  sessionRef: MutableRefObject<Session | null>;
  cards: ReviewCard[];
  setCards: Dispatch<SetStateAction<ReviewCard[]>>;
  cardsRef: MutableRefObject<ReviewCard[]>;
  results: SessionLog | null;
  setResults: Dispatch<SetStateAction<SessionLog | null>>;
  resultsRef: MutableRefObject<SessionLog | null>;
  localDrafts: ReturnType<typeof useVocabularyLocalDrafts>;
  localDraftsRef: MutableRefObject<ReturnType<typeof useVocabularyLocalDrafts>>;
  queueSelection: ReturnType<typeof usePracticeQueueSelection>;
  audioLoop: ReturnType<typeof usePracticeAudioLoop>;
}) {
  const {
    state: fbState,
    booted: fbBooted,
    vocabularyCatalogRevision,
    loadVocabularyCatalog,
    ensureVocabularySession,
    ensurePlanningRows,
  } = fb;
  const {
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
    unitId,
    wrongOnly,
    catalogUnits,
    catalogMemberships,
    filter,
    unitQueue,
    learningBatch,
    queue,
    studyReady,
  } = queueSelection;
  const {
    setAudioStatus,
    playedIndex,
    stopAudio,
    disposeAudio,
    playCardRef,
    runAudioLoop,
    replayCard,
  } = audioLoop;

  const [resume, setResume] = useState(() => readVocabularyDraft(accountId()));
  const resumeSessionId = params.get('resumeSessionId');
  useEffect(() => {
    if (!localDrafts.ready || sessionRef.current) return;
    const rows = localDrafts.drafts;
    setResume(
      (
        rows.find((row) => row.session.id === resumeSessionId) ||
        rows.find((row) => Boolean(planId) && row.session.planId === planId) ||
        rows[0]
      )?.session || null,
    );
  }, [localDrafts.ready, localDrafts.drafts, planId, resumeSessionId, sessionRef]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const departure = useRef<PracticeNavigationRequest | null>(null);
  useEffect(() => {
    if (!exitOpen) departure.current = null;
  }, [exitOpen]);
  const [incompleteOpen, setIncompleteOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [retryPreparing, setRetryPreparing] = useState(false);
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [submissionOutcome, setSubmissionOutcome] = useState<VocabularySubmissionOutcome | null>(
    null,
  );
  const resultFilter = ['all', 'incorrect', 'unanswered', 'pending', 'flagged'].includes(
    params.get('resultFilter') || '',
  )
    ? params.get('resultFilter')!
    : 'all';
  function setResultFilter(value: string) {
    const next = new URLSearchParams(params);
    if (value === 'all') next.delete('resultFilter');
    else next.set('resultFilter', value);
    setParams(next, { replace: true, state: location.state });
  }

  const pendingCommit = useRef<Prepared | null>(null);
  const submittedFromRoute = useRef<string | null>(null);
  const savingRef = useRef(false);
  const recoveringRef = useRef(false);
  const autoRecovery = useRef<string | null>(null);
  const retryGeneration = useRef(0);
  const retryPreparingRef = useRef(false);
  const routeKeyRef = useRef(location.key);
  routeKeyRef.current = location.key;
  const startedAt = useRef(Date.now());
  const cardShownAtRef = useRef(Date.now());
  const navigationBypassRef = useRef(false);
  const getBoundedCardDurationMs = useCallback(
    () => Math.max(0, Math.min(120_000, Date.now() - cardShownAtRef.current)),
    [],
  );
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDraft = useRef<Session | null>(null);
  const cancelDraft = useCallback(() => {
    if (draftTimer.current !== null) clearTimeout(draftTimer.current);
    draftTimer.current = null;
    pendingDraft.current = null;
  }, []);
  const flushDraft = useCallback(async () => {
    const draft = pendingDraft.current;
    cancelDraft();
    if (!draft || owner.current !== accountId()) {
      await localDraftsRef.current.flush();
      return;
    }
    const written = await localDraftsRef.current.save(draft);
    if (mounted.current) setStorageError(!written);
  }, [cancelDraft, localDraftsRef, mounted, owner]);
  const answerFields = useRef<(HTMLInputElement | HTMLTextAreaElement | null)[]>([]);

  useEffect(() => {
    mounted.current = true;
    const hidden = () => {
      if (document.hidden) {
        void flushDraft();
        stopAudio();
        setAudioStatus('Audio paused');
      }
    };
    const onPageHideOrUnload = () => {
      void flushDraft();
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', onPageHideOrUnload);
    window.addEventListener('beforeunload', onPageHideOrUnload);
    return () => {
      void flushDraft();
      mounted.current = false;
      retryGeneration.current += 1;
      disposeAudio();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', onPageHideOrUnload);
      window.removeEventListener('beforeunload', onPageHideOrUnload);
    };
  }, [stopAudio, disposeAudio, flushDraft, mounted, setAudioStatus]);

  const vocabularySettings = fbState.settings?.vocabulary;
  useEffect(() => {
    const currentOwner = accountId();
    if (currentOwner === owner.current) return;
    cancelDraft();
    stopAudio();
    owner.current = currentOwner;
    retryGeneration.current += 1;
    retryPreparingRef.current = false;
    setRetryPreparing(false);
    sessionRef.current = null;
    pendingCommit.current = null;
    submittedFromRoute.current = null;
    savingRef.current = false;
    setSession(null);
    setCards([]);
    setResults(null);
    setSubmissionOutcome(null);
    setResume(readVocabularyDraft(currentOwner));
    setError('');
    setSaving(false);
    recoveringRef.current = false;
    setRecovering(false);
    setSettingsOpen(false);
    setExitOpen(false);
    setIncompleteOpen(false);
    setAudioStatus('');
    setPreferences(normalizeVocabularyPreferences(vocabularySettings));
  }, [
    fbState,
    vocabularySettings,
    cancelDraft,
    stopAudio,
    owner,
    sessionRef,
    setSession,
    setCards,
    setResults,
    setAudioStatus,
    setPreferences,
  ]);

  const replaceSession = useCallback(
    (next: Session | null, deferDraft = false) => {
      if (owner.current !== accountId()) return;
      sessionRef.current = next;
      setSession(next);
      cancelDraft();
      if (next) {
        if (deferDraft) {
          pendingDraft.current = next;
          draftTimer.current = setTimeout(() => void flushDraft(), 250);
        } else {
          void localDraftsRef.current.save(next).then((written) => {
            if (mounted.current) setStorageError(!written);
          });
        }
      }
    },
    [cancelDraft, flushDraft, localDraftsRef, mounted, owner, sessionRef, setSession],
  );

  const { answered, flagged } = useMemo(() => {
    if (!session) return { answered: 0, flagged: 0 };
    let answeredCount = 0;
    let flaggedCount = 0;
    for (const card of cards) {
      const answer = session.answers[card.id];
      if (answer?.response.trim()) answeredCount += 1;
      if (answer?.flagged) flaggedCount += 1;
    }
    return { answered: answeredCount, flagged: flaggedCount };
  }, [session, cards]);
  const count = session?.cardIds.length || 0;
  const locked = saving || recovering || Boolean(pendingCommit.current);
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const currentIndex = session?.index || 0;
  const pageStart = Math.floor(currentIndex / 50) * 50;
  const visibleCards = useMemo(
    () =>
      cards
        .slice(pageStart, pageStart + 50)
        .map((card, offset) => ({ card, index: pageStart + offset })),
    [cards, pageStart],
  );
  const resultRows = useMemo(
    () =>
      results?.results.filter(
        (row) =>
          resultFilter === 'all' ||
          (resultFilter === 'incorrect' &&
            (row.result === 'failure' || row.result === 'partial')) ||
          (resultFilter === 'unanswered' && !row.response.trim()) ||
          (resultFilter === 'pending' &&
            row.result === 'pending' &&
            row.errorType !== 'unanswered') ||
          (resultFilter === 'flagged' && row.flagged),
      ) || [],
    [results, resultFilter],
  );
  const resultUnitId =
    results?.selection?.kind === 'unit' || results?.selection?.kind === 'learning-batch'
      ? results.selection.unitId
      : null;
  const nextBatch = useMemo(() => {
    if (
      results?.selection?.kind !== 'learning-batch' ||
      results.results.some((row) => !row.response.trim())
    ) {
      return null;
    }
    const selected = results.selection;
    try {
      const next = buildLearningBatch(
        fbState,
        selected.bookId,
        selected.unitId,
        selected.batchIndex + 1,
        selected.batchSize,
        results.mode,
      );
      return `/vocabulary/wordbooks/${encodeURIComponent(selected.bookId)}/groups/${encodeURIComponent(selected.unitId)}/learn?${new URLSearchParams({
        word: next.cards[0].entryId,
        batch: String(next.selection.batchIndex),
        batchSize: String(selected.batchSize),
      })}`;
    } catch {
      return null;
    }
  }, [fbState, results]);
  const nextGroup = useMemo(() => {
    void vocabularyCatalogRevision;
    if (!results) return null;
    const resultBookId = results.filter.bookId;
    const bookUnits = catalogUnits.filter((unit) => unit.bookId === resultBookId);
    if (!bookUnits.length) return null;
    const parentIds = new Set<string>();
    const orderById = new Map<string, number>();
    for (const unit of bookUnits) {
      if (unit.parentId) parentIds.add(unit.parentId);
      orderById.set(unit.id, unit.order || 0);
    }
    const orderedGroups = bookUnits
      .filter((unit) => unit.kind !== 'chapter' && !parentIds.has(unit.id))
      .sort(
        (a, b) =>
          ((a.parentId ? orderById.get(a.parentId) : 0) || 0) -
            ((b.parentId ? orderById.get(b.parentId) : 0) || 0) ||
          (a.order || 0) - (b.order || 0),
      );
    const resultGroupIndex = orderedGroups.findIndex((unit) => unit.id === resultUnitId);
    if (resultGroupIndex < 0) return null;
    const currentGroup = orderedGroups[resultGroupIndex];
    const membershipsByUnit = new Map<string, string[]>();
    for (const item of catalogMemberships) {
      if (item.bookId !== resultBookId) continue;
      const list = membershipsByUnit.get(item.unitId);
      if (list) list.push(item.entryId);
      else membershipsByUnit.set(item.unitId, [item.entryId]);
    }
    const currentGroupIds = membershipsByUnit.get(currentGroup.id) || [];
    const completedGroup =
      vocabularyGroupProgress(fbState, { ...currentGroup, studyEntryIds: currentGroupIds }) ===
      'Studied';
    if (results.selection?.kind === 'learning-batch' && !completedGroup) return null;
    return (
      orderedGroups.slice(resultGroupIndex + 1).find((unit) => {
        const ids = membershipsByUnit.get(unit.id) || [];
        return (
          vocabularyGroupProgress(fbState, { ...unit, studyEntryIds: ids }) !== 'Studied'
        );
      }) || null
    );
  }, [
    results,
    resultUnitId,
    fbState,
    catalogUnits,
    catalogMemberships,
    vocabularyCatalogRevision,
  ]);
  const recent = useMemo(
    () =>
      [...((fbState.vocabularySessions || []) as SessionLog[])]
        .sort(
          (a, b) =>
            Date.parse(b.submittedAt || b.startedAt) - Date.parse(a.submittedAt || a.startedAt),
        )
        .slice(0, 5)
        .map(presentVocabularySession),
    [fbState.vocabularySessions],
  );

  const sessionIdParam = params.get('sessionId');
  const vocabularySessions = fbState.vocabularySessions;
  useEffect(() => {
    if (sessionRef.current || savingRef.current) return;
    const id = historySessionId || sessionIdParam;
    if (!id) {
      // Account/plan commits can arrive before the history transition commits.
      // Keep the saved result visible on its submitting route in that interval.
      if (submittedFromRoute.current === routeKeyRef.current) return;
      submittedFromRoute.current = null;
      setResults(null);
      return;
    }
    submittedFromRoute.current = null;
    const record = ((vocabularySessions || []) as SessionLog[]).find(
      (row) => row.id === id,
    );
    if (record) {
      setResults(presentVocabularySession(record));
      setCards([]);
      setError('');
      // A refreshed or deep-linked result has none of the session's words loaded.
      // Read every tested entry from its own frozen book/group so the exact tested
      // sense, part of speech, definition and example can be rendered.
      for (const request of historicalCatalogRequests(record)) {
        const { bookId: requestBook, ...options } = request;
        void new Promise((resolve) =>
          resolve(loadVocabularyCatalog?.(requestBook, options)),
        ).catch(() => {
          /* historical view remains available from frozen rows */
        });
      }
    } else if (fbBooted) {
      setResults(null);
      setError('');
      if (!ensureVocabularySession) {
        setError('This saved session is unavailable for this account.');
        return;
      }
      let active = true;
      void ensureVocabularySession(id).then(
        (loadedRecord) => {
          if (active && !loadedRecord) setError('This saved session is unavailable for this account.');
        },
        () => {
          if (active) setError('This result could not be loaded. Refresh this page to retry.');
        },
      );
      return () => {
        active = false;
      };
    }
  }, [
    historySessionId,
    sessionIdParam,
    vocabularySessions,
    fbBooted,
    ensureVocabularySession,
    loadVocabularyCatalog,
    sessionRef,
    setCards,
    setResults,
  ]);

  const resultsPlanId = results?.planId;
  const resultsPlanKnown = Boolean(
    resultsPlanId &&
      (fbState.plans as { id: string }[] | undefined)?.some((plan) => plan.id === resultsPlanId),
  );
  const resultsPlanKey = JSON.stringify([accountId(), resultsPlanId || '']);
  const [resultsPlanRead, setResultsPlanRead] = useState<{
    key: string;
    status: 'ready' | 'error';
  }>();
  const [resultsPlanRetry, setResultsPlanRetry] = useState(0);
  // Completed or old tasks are paged out of the account load. Read the linked row
  // before the saved result reports what happened to its task.
  useEffect(() => {
    if (!resultsPlanId || resultsPlanKnown || submissionOutcome?.planId === resultsPlanId) return;
    let active = true;
    const requestOwner = accountId();
    new Promise((resolve) => resolve(ensurePlanningRows?.([resultsPlanId])))
      .then(() => {
        if (active && requestOwner === accountId()) {
          setResultsPlanRead({ key: resultsPlanKey, status: 'ready' });
        }
      })
      .catch(() => {
        if (active && requestOwner === accountId()) {
          setResultsPlanRead({ key: resultsPlanKey, status: 'error' });
        }
      });
    return () => {
      active = false;
    };
  }, [
    resultsPlanId,
    resultsPlanKnown,
    resultsPlanKey,
    resultsPlanRetry,
    submissionOutcome?.planId,
    ensurePlanningRows,
  ]);
  const resultsPlanStatus: 'ready' | 'loading' | 'error' =
    !resultsPlanId || resultsPlanKnown || submissionOutcome?.planId === resultsPlanId
      ? 'ready'
      : resultsPlanRead?.key !== resultsPlanKey
        ? 'loading'
        : resultsPlanRead.status;
  const retryResultsPlan = () => {
    setResultsPlanRead(undefined);
    setResultsPlanRetry((value) => value + 1);
  };

  const resultReturnParams = new URLSearchParams(params);
  resultReturnParams.delete('sessionId');
  const resultReturnTo = results
    ? vocabularyResultUrl(results.id, params)
    : `${location.pathname}?${resultReturnParams}`;

  type BeginOptions = {
    filter?: ReviewQueueFilter;
    preferences?: VocabularyPreferences;
  };
  function begin(
    selected = queue,
    chosenMode = mode,
    selection?: VocabularySessionSelection,
    options: BeginOptions = {},
  ) {
    if (
      !owned() ||
      (!localDraftsRef.current.ready && !selection) ||
      !selected.length ||
      (!selection && !studyReady)
    ) {
      return;
    }
    const planSelection = Boolean(
      boundVocabularyPlan &&
        (!selection ||
          (selection.kind === 'learning-batch' &&
            selection.bookId === boundVocabularyPlan.target.bookId &&
            selection.unitId === boundVocabularyPlan.target.unitId &&
            JSON.stringify(selection.cards) === JSON.stringify(boundVocabularyPlan.target.cards))),
    );
    if (planSelection && boundVocabularyPlan) {
      if (
        chosenMode !== boundAssessmentMode ||
        JSON.stringify(selected.map((card) => ({ entryId: card.entryId, senseId: card.senseId }))) !==
          JSON.stringify(boundVocabularyPlan.target.cards)
      ) {
        setError('The planned assessment is unavailable. Return to this task and retry.');
        return;
      }
      chosenMode = boundAssessmentMode!;
    }
    stopAudio();
    pendingCommit.current = null;
    setSubmissionOutcome(null);
    playedIndex.current = -1;
    const ordered = [...selected];
    const chosenSelection =
      selection ||
      (plannedReview && boundVocabularyPlan
        ? { kind: 'planned-review' as const, planId: boundVocabularyPlan.id, cards: plannedReview }
        : undefined) ||
      learningBatch.batch?.selection ||
      (study
        ? {
            kind: (unitQueue && unitQueue.unavailableWords > 0 ? 'specialist' : 'unit') as
              | 'specialist'
              | 'unit',
            bookId,
            unitId,
          }
        : { kind: 'batch' as const });
    const chosenPreferences = {
      ...normalizeVocabularyPreferences(options.preferences || preferences),
      ...((study && chosenSelection.kind === 'unit') ||
      chosenSelection.kind === 'learning-batch' ||
      chosenSelection.kind === 'planned-review'
        ? { order: 'source' as const }
        : {}),
      ...(!selection && plannedReview ? { sessionSize: plannedReview.length } : {}),
      mode: chosenMode,
    };
    let finalOrdered = ordered;
    if (chosenSelection.kind === 'planned-review') {
      /* The account target defines the order. */
    } else if (earlyReview && !selection && !wrongOnly) {
      finalOrdered.sort(
        (a, b) =>
          (a.scheduledDueAt || a.dueAt).localeCompare(b.scheduledDueAt || b.dueAt) ||
          a.id.localeCompare(b.id),
      );
    } else if (chosenPreferences.order === 'source' && chosenSelection.kind !== 'unit') {
      finalOrdered = orderReviewCards(finalOrdered, fb.state, filter);
    } else if (chosenPreferences.order === 'due') {
      finalOrdered.sort((a, b) =>
        (a.scheduledDueAt ?? '\uffff').localeCompare(b.scheduledDueAt ?? '\uffff'),
      );
    } else if (chosenPreferences.order === 'random') {
      for (let i = finalOrdered.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [finalOrdered[i], finalOrdered[j]] = [finalOrdered[j], finalOrdered[i]];
      }
    }
    const candidates = clone(finalOrdered);
    const next = createVocabularySession(
      candidates,
      chosenMode,
      chosenPreferences,
      chosenSelection.kind === 'unit' ||
        chosenSelection.kind === 'specialist' ||
        chosenSelection.kind === 'learning-batch'
        ? { bookId, unitId, dueOnly: false }
        : chosenSelection.kind === 'planned-review'
          ? { mode: chosenMode as VocabularyMode, dueOnly: false }
          : options.filter || Object.assign({ ...filter }, { wrongOnly }),
      chosenSelection,
      { explicitMeanings: !queueSelection.dueOnly && !wrongOnly && queueSelection.customCardIds !== null },
    );
    next.returnTo = back.to;
    next.sourceSnapshot =
      planSelection && boundVocabularyPlan
        ? {
            origin: boundVocabularyPlan.origin || 'automatic',
            planId: boundVocabularyPlan.id,
            dateKey: boundVocabularyPlan.dateKey,
            title: boundVocabularyPlan.title,
          }
        : { origin: 'self-directed' };
    if (planSelection && boundVocabularyPlan) next.planId = boundVocabularyPlan.id;
    const frozen = next.cardIds.map(
      (identity) => (next.cardSnapshots || candidates).find((card) => card.id === identity.id)!,
    );
    navigationBypassRef.current = false;
    startedAt.current = Date.now();
    cardShownAtRef.current = startedAt.current;
    cardsRef.current = frozen;
    setCards(frozen);
    setResults(null);
    const setupParams = new URLSearchParams(params);
    setupParams.delete('sessionId');
    setupParams.delete('resultFilter');
    setParams(setupParams, { replace: true, state: location.state });
    setResume(null);
    setError('');
    setAudioStatus('');
    if (options.preferences) {
      preferencesRef.current = chosenPreferences;
      setPreferences(chosenPreferences);
    }
    replaceSession(next);
    if (chosenMode === 'audio' && chosenPreferences.autoPlay) void runAudioLoop(0);
    deferAnswerFocus(() => answerFields.current[0]?.focus());
  }

  async function recover(selectedResume = resume) {
    const activeResume = selectedResume;
    if (!activeResume || !owned() || recoveringRef.current) return;
    setSubmissionOutcome(null);
    const recoveryOwner = owner.current;
    recoveringRef.current = true;
    setRecovering(true);
    setError('');
    try {
      if (
        activeResume.selection?.kind === 'unit' ||
        activeResume.selection?.kind === 'specialist' ||
        activeResume.selection?.kind === 'learning-batch'
      ) {
        try {
          await fb.loadVocabularyCatalog?.(activeResume.selection.bookId, {
            unitId: activeResume.selection.unitId,
            entryIds: activeResume.cardSnapshots?.map((card) => card.entryId),
          });
        } catch {
          if (owned() && recoveryOwner === accountId()) {
            setError(
              'The saved wordbook could not be loaded. Your answers are still here. Retry resuming when the connection is available.',
            );
          }
          return;
        }
        if (!owned() || recoveryOwner !== accountId()) return;
      } else {
        // A single-word or retry draft can contain frozen cards for entries the
        // learner has never saved. The setup page may still be fetching them.
        const planned = activeResume.selection?.kind === 'planned-review' ? activeResume.selection.cards : undefined;
        const entryIds = new Set((planned ?? activeResume.cardIds).map((ref) => ref.entryId));
        if (!planned) {
          for (const entry of fb.stateRef.current.vocabulary) entryIds.delete(entry.id);
          for (const entry of VOCABULARY_CATALOG.entries) entryIds.delete(entry.id);
        }
        if (entryIds.size) {
          const { bookId, unitId } = activeResume.filter ?? {};
          try {
            const loaded = await fb.loadVocabularyCatalog?.(planned ? undefined : bookId, {
              entryIds: [...entryIds],
              ...(!planned && unitId ? { unitId } : {}),
            });
            if (loaded === false) throw new Error('Resource unavailable');
          } catch {
            if (owned() && recoveryOwner === accountId()) {
              setError('The saved review could not be loaded. Your answers are still here. Retry resuming.');
            }
            return;
          }
          if (!owned() || recoveryOwner !== accountId()) return;
        }
      }
      const recoveryState = fb.stateRef.current;
      const frozen =
        activeResume.cardSnapshots ||
        activeResume.cardIds
          .map((identity) => {
            const entry =
              ((recoveryState.vocabulary as VocabularyEntry[]) || []).find(
                (item) => item.id === identity.entryId,
              ) ||
              (VOCABULARY_CATALOG.entries as unknown as VocabularyEntry[]).find(
                (item) => item.id === identity.entryId,
              );
            return entry &&
              !entry.tags.includes('archived') &&
              entry.senses.some((sense) => sense.id === identity.senseId)
              ? ({
                  ...identity,
                  mode:
                    activeResume.mode === 'audio'
                      ? 'dictation'
                      : (identity.mode as VocabularyMode),
                  entry,
                  sources: entry.sources,
                  dimension: 'meaning',
                  dueAt: entry.createdAt,
                } as ReviewCard)
              : null;
          })
          .filter((card): card is ReviewCard => Boolean(card));
      if (frozen.length !== activeResume.cardIds.length) {
        setError(
          'This saved session includes words that are no longer available. Discard it to start a new session.',
        );
        return;
      }
      playedIndex.current = -1;
      pendingCommit.current = null;
      navigationBypassRef.current = false;
      startedAt.current = Date.now();
      cardShownAtRef.current = startedAt.current;
      const next = {
        ...activeResume,
        status: 'active' as const,
        index: Math.min(activeResume.index, frozen.length - 1),
      };
      if (next.submittedAt) {
        pendingCommit.current = buildVocabularySessionCommit(fb.stateRef.current, next, frozen);
      }
      cardsRef.current = clone(frozen);
      setCards(cardsRef.current);
      setResults(null);
      setPreferences(normalizeVocabularyPreferences(activeResume.preferences));
      setMode(activeResume.mode);
      setResume(null);
      setError(
        next.submittedAt ? 'This session still needs to be saved. Retry your submission.' : '',
      );
      if (next.returnTo) {
        const recoveryParams = new URLSearchParams(params);
        recoveryParams.set('returnTo', next.returnTo);
        if (next.planId) recoveryParams.set('planId', next.planId);
        const baseState =
          location.state && typeof location.state === 'object'
            ? (location.state as Record<string, unknown>)
            : {};
        setParams(recoveryParams, {
          replace: true,
          state: { ...baseState, vocabularyReturn: undefined },
        });
      }
      replaceSession(next);
      deferAnswerFocus(() => answerFields.current[next.index]?.focus());
    } finally {
      recoveringRef.current = false;
      if (mounted.current) setRecovering(false);
    }
  }

  async function reloadSavedSession() {
    const current = sessionRef.current;
    if (!current || !owned() || savingRef.current || recoveringRef.current) return;
    cancelDraft();
    stopAudio();
    setRecovering(true);
    const rows = await localDraftsRef.current.reload();
    if (!owned()) return;
    const saved = rows?.find((row) => row.session.id === current.id);
    if (!saved) {
      setRecovering(false);
      setError('The saved draft could not be found. Your answers in this tab are retained.');
      return;
    }
    await recover(saved.session);
  }
  async function retryLocalDraft() {
    const current = sessionRef.current;
    if (!current || !owned() || savingRef.current) return;
    cancelDraft();
    const saved = await localDraftsRef.current.save(current);
    if (owned()) setStorageError(!saved);
  }
  const updateAnswer = useCallback(
    (index: number, response: string) => {
      const card = cardsRef.current[index];
      if (lockedRef.current || !sessionRef.current || !card || !owned()) return;
      replaceSession(
        updateVocabularySessionAnswer(sessionRef.current, card.id, response, {
          durationMs: getBoundedCardDurationMs(),
        }),
        true,
      );
    },
    [cardsRef, getBoundedCardDurationMs, owned, replaceSession, sessionRef],
  );
  const finalizeAnswer = useCallback(
    (index: number, flush = true) => {
      if (flush) void flushDraft();
      const current = sessionRef.current;
      if (
        lockedRef.current ||
        !current ||
        current.preferences.feedback !== 'immediate' ||
        current.mode === 'audio' ||
        !owned()
      ) {
        return;
      }
      const card = cardsRef.current[index];
      if (!card) return;
      const answer = current.answers[card.id];
      if (!answer?.response.trim() || answer.revealed) return;
      const evaluation = evaluateVocabularySessionAnswer(card, answer.response, {
        result: answer.result,
        verification: answer.verification as 'pending' | 'self-reported',
      });
      replaceSession(
        {
          ...current,
          answers: {
            ...current.answers,
            [card.id]: { ...answer, result: evaluation.result, revealed: true },
          },
        },
        !flush,
      );
    },
    [cardsRef, flushDraft, owned, replaceSession, sessionRef],
  );
  const focusCard = useCallback(
    (index: number, forcePlayback = false, focusAnswer = true) => {
      if (
        !sessionRef.current ||
        lockedRef.current ||
        index < 0 ||
        index >= cardsRef.current.length ||
        !owned()
      ) {
        return;
      }
      if (index !== sessionRef.current.index) {
        finalizeAnswer(sessionRef.current.index, false);
        stopAudio();
        startedAt.current = Date.now();
        cardShownAtRef.current = startedAt.current;
        replaceSession({ ...sessionRef.current!, index });
      }
      if (forcePlayback) {
        playedIndex.current = index;
        void playCardRef.current(index);
      }
      if (!focusAnswer) return;
      deferAnswerFocus(() => {
        const field = answerFields.current[index];
        field?.focus();
        field?.closest('.practice-answer-row')?.scrollIntoView?.({ block: 'nearest' });
      });
    },
    [cardsRef, finalizeAnswer, owned, playCardRef, playedIndex, replaceSession, sessionRef, stopAudio],
  );
  const advance = useCallback(
    (index: number) => {
      finalizeAnswer(index);
      if (index < cardsRef.current.length - 1) focusCard(index + 1);
    },
    [cardsRef, finalizeAnswer, focusCard],
  );
  const toggleFlag = useCallback(
    (index: number) => {
      const current = sessionRef.current;
      const card = cardsRef.current[index];
      if (!current || !card || lockedRef.current || !owned()) return;
      const answer = current.answers[card.id] || {
        response: '',
        answeredAt: new Date().toISOString(),
        durationMs: 0,
      };
      replaceSession({
        ...current,
        answers: {
          ...current.answers,
          [card.id]: { ...answer, flagged: !answer.flagged },
        },
      });
    },
    [cardsRef, owned, replaceSession, sessionRef],
  );
  const revealHint = useCallback(
    (index: number) => {
      const current = sessionRef.current;
      const card = cardsRef.current[index];
      if (!current || !card || lockedRef.current || !owned()) return;
      const existing = current.answers[card.id];
      replaceSession({
        ...current,
        answers: {
          ...current.answers,
          [card.id]: {
            ...(existing || {
              response: '',
              answeredAt: new Date().toISOString(),
              durationMs: 0,
            }),
            usedHint: true,
          },
        },
      });
    },
    [cardsRef, owned, replaceSession, sessionRef],
  );
  const reportProduction = useCallback(
    (index: number, result: VocabularyResult) => {
      const current = sessionRef.current;
      const card = cardsRef.current[index];
      if (!current || !card || lockedRef.current || !owned()) return;
      const answer = current.answers[card.id];
      if (!answer) return;
      replaceSession(
        updateVocabularySessionAnswer(current, card.id, answer.response, {
          result,
          verification: result === 'pending' ? 'pending' : 'self-reported',
        }),
      );
    },
    [cardsRef, owned, replaceSession, sessionRef],
  );

  async function submit(force = false) {
    const current = sessionRef.current;
    if (!current || savingRef.current || !owned()) return;
    if (
      !force &&
      !pendingCommit.current &&
      cards.some((card) => !current.answers[card.id]?.response.trim())
    ) {
      setIncompleteOpen(true);
      return;
    }
    setIncompleteOpen(false);
    stopAudio();
    setError('');
    setSaving(true);
    savingRef.current = true;
    const submittingOwner = owner.current;
    try {
      if (!pendingCommit.current) {
        pendingCommit.current = buildVocabularySessionCommit(
          fb.stateRef.current,
          current,
          cardsRef.current,
        );
      }
      const prepared = pendingCommit.current;
      // A tab must own the latest local revision before submitting this ID.
      // Save the exact frozen submission explicitly: a queued save can resolve
      // false on a revision conflict without rejecting its promise.
      const frozen = { ...current, submittedAt: prepared.sessionRecord.submittedAt };
      cancelDraft();
      sessionRef.current = frozen;
      setSession(frozen);
      if (!(await localDraftsRef.current.save(frozen))) {
        setStorageError(true);
        setError(
          'This session could not be saved locally. If it changed in another tab, pause here and reload its saved draft before submitting. Your responses are still here.',
        );
        return;
      }
      if (!owned() || owner.current !== submittingOwner) return;
      let feedback = '';
      const saved = await fb.persistVocabularySession(prepared.state, current.id, {
        onError: (message: string) => {
          feedback = message;
        },
        onResult: (outcome: VocabularySubmissionOutcome) => setSubmissionOutcome(outcome),
      });
      if (!owned() || owner.current !== submittingOwner) return;
      if (!saved) {
        setError(`${feedback || 'This session could not be saved.'} Your responses are still here.`);
        return;
      }
      await localDraftsRef.current.remove(current.id);
      cancelDraft();
      setResume(null);
      submittedFromRoute.current = location.key;
      setResults(prepared.sessionRecord);
      const resultParams = new URLSearchParams(params);
      resultParams.set('sessionId', prepared.sessionRecord.id);
      resultParams.delete('resultFilter');
      resultParams.delete('sessionId');
      navigationBypassRef.current = true;
      navigate(
        `/vocabulary/history/${encodeURIComponent(prepared.sessionRecord.id)}?${resultParams}`,
        { replace: true, state: location.state },
      );
      sessionRef.current = null;
      setSession(null);
      pendingCommit.current = null;
      setStorageError(false);
    } catch {
      if (owned() && owner.current === submittingOwner) {
        setError('This session could not be saved. Your responses are still here.');
      }
    } finally {
      if (owned() && owner.current === submittingOwner) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  }

  async function savePreferences(next: VocabularyPreferences) {
    if (!owned()) return false;
    const savingOwner = owner.current;
    const saved = await fb.saveVocabularyPreferences(next);
    if (!saved || !owned() || savingOwner !== owner.current) return false;
    setPreferences(normalizeVocabularyPreferences(next));
    stopAudio();
    playedIndex.current = -1;
    setAudioStatus(next.volume === 0 ? 'Audio is muted' : '');
    return true;
  }

  const hasSession = Boolean(session);
  useEffect(() => {
    if (!hasSession) navigationBypassRef.current = false;
  }, [hasSession]);

  usePracticeNavigationGuard({
    active: Boolean(session),
    bypassRef: navigationBypassRef,
    onBeforeUnload: () => {
      void flushDraft();
    },
    onConfirmLeave: (proceed, destination) => {
      if (savingRef.current) return;
      departure.current = { path: destination || '', proceed };
      stopAudio();
      setExitOpen(true);
    },
  });

  async function exit(keep: boolean) {
    if (!owned() || saving) return;
    stopAudio();
    const target = departure.current;
    cancelDraft();
    if (keep && sessionRef.current) {
      const paused = { ...sessionRef.current, status: 'paused' as const };
      if (!(await localDraftsRef.current.save(paused))) {
        setStorageError(true);
        setError('Your local draft could not be saved. Keep this page open and retry.');
        return;
      }
      setResume(paused);
    } else {
      if (sessionRef.current && !(await localDraftsRef.current.remove(sessionRef.current.id))) {
        setStorageError(true);
        return;
      }
      setResume(null);
    }
    departure.current = null;
    setExitOpen(false);
    pendingCommit.current = null;
    sessionRef.current = null;
    setSession(null);
    setCards([]);
    setError('');
    setAudioStatus('');
    if (target) {
      target.proceed();
      return;
    }
    const locationReturn = (location.state as { vocabularyReturn?: unknown } | null)?.vocabularyReturn;
    if (params.get('returnTo') || locationReturn) back.goBack();
  }

  function resetResults() {
    const record = results;
    setSubmissionOutcome(null);
    submittedFromRoute.current = null;
    retryGeneration.current += 1;
    retryPreparingRef.current = false;
    setRetryPreparing(false);
    stopAudio();
    setResults(null);
    setCards([]);
    setError('');
    const next = new URLSearchParams(params);
    next.delete('sessionId');
    next.delete('resultFilter');
    next.delete('returnTo');
    if (record) {
      Object.entries(record.filter || {}).forEach(([key, value]) => {
        if (value !== undefined) next.set(key, String(value));
      });
      next.set('mode', record.mode);
    }
    if (record?.selection?.kind === 'learning-batch') {
      next.set('batch', String(record.selection.batchIndex));
      next.set('batchSize', String(record.selection.batchSize));
      next.set('batchCards', JSON.stringify(record.selection.cards));
    }
    next.delete('planId');
    next.delete('resume');
    const setup =
      record?.selection && 'bookId' in record.selection
        ? '/vocabulary/study'
        : '/vocabulary/review';
    navigate(`${setup}${next.toString() ? `?${next}` : ''}`, {
      state: vocabularyForwardState(location),
    });
  }

  async function discardResume() {
    cancelDraft();
    if (resume && !(await localDraftsRef.current.remove(resume.id))) {
      setStorageError(true);
      return;
    }
    setResume(null);
    setError('');
  }

  function showRecentSession(log: SessionLog) {
    setSubmissionOutcome(null);
    setResults(log);
    setCards([]);
    const next = new URLSearchParams(params);
    next.set('sessionId', log.id);
    next.delete('resultFilter');
    next.delete('sessionId');
    navigate(`/vocabulary/history/${encodeURIComponent(log.id)}?${next}`, {
      state: vocabularyForwardState(location),
    });
  }

  const registerAnswerField = useCallback(
    (index: number, element: HTMLInputElement | HTMLTextAreaElement | null) => {
      answerFields.current[index] = element;
    },
    [],
  );

  function pauseSession() {
    void flushDraft();
    stopAudio();
    setExitOpen(true);
  }

  function handleWorkbenchKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!session || locked || settingsOpen || exitOpen || incompleteOpen) return;
    const currentCard = cards[currentIndex];
    const currentAnswer = currentCard ? session.answers[currentCard.id] : undefined;
    practiceKeyboard(event, {
      index: currentIndex,
      count,
      pageStart,
      autoAdvance: session.preferences.autoAdvance,
      layout: session.preferences.layout,
      feedback: session.preferences.feedback,
      mode: session.mode,
      revealed: Boolean(currentAnswer?.revealed),
      hasResponse: Boolean(currentAnswer?.response.trim()),
      move: focusCard,
      finalize: finalizeAnswer,
      play: () => replayCard(),
      pause: pauseSession,
      submit: () => void submit(),
    });
  }

  async function retryMistakes() {
    if (!results || !owned() || retryPreparingRef.current || sessionRef.current) return;
    const retryOwner = owner.current;
    const routeKey = location.key;
    const generation = ++retryGeneration.current;
    const active = () =>
      owned() &&
      retryOwner === accountId() &&
      generation === retryGeneration.current &&
      routeKey === routeKeyRef.current &&
      resultsRef.current?.id === results.id &&
      !sessionRef.current;
    retryPreparingRef.current = true;
    setRetryPreparing(true);
    setError('');
    try {
      const sourceBook =
        results.selection && 'bookId' in results.selection
          ? results.selection.bookId
          : results.filter.bookId;
      const books = new Set(
        [
          sourceBook,
          ...results.results
            .filter((row) => row.result === 'failure' || row.result === 'partial')
            .map((row) => row.context?.bookId),
        ].filter((book): book is string => Boolean(book && book !== 'all')),
      );
      for (const book of books) {
        const selectedUnit =
          results.selection && 'unitId' in results.selection
            ? results.selection.unitId
            : results.filter.unitId;
        await fb.loadVocabularyCatalog?.(book, {
          ...(book === sourceBook && selectedUnit && selectedUnit !== 'all'
            ? { unitId: selectedUnit }
            : {}),
          entryIds: results.results
            .filter((row) => row.result === 'failure' || row.result === 'partial')
            .map((row) => row.entryId),
        });
        if (!active()) return;
      }
      if (!active()) return;
      const retryFilter: ReviewQueueFilter =
        results.selection && 'bookId' in results.selection
          ? {
              ...results.filter,
              bookId: results.selection.bookId,
              unitId: results.selection.unitId,
              dueOnly: false,
            }
          : { ...results.filter, dueOnly: false };
      const retry = resolveVocabularyRetry(fb.stateRef.current, results, cards);
      if (retry.unavailable.length) {
        setError(
          `Retry is unavailable for ${retry.unavailable.length} saved ${retry.unavailable.length === 1 ? 'question' : 'questions'}: ${retry.unavailable.map((row) => row.term).join(', ')}. The original word, sense, or task could not be restored. No retry has started; the saved results are unchanged.`,
        );
        return;
      }
      begin(retry.cards, results.mode, { kind: 'retry' }, {
        filter: retryFilter,
        preferences: results.preferences,
      });
      const retrySession = sessionRef.current as Session | null;
      if (retrySession) replaceSession({ ...retrySession, parentSessionId: results.id });
    } catch {
      if (active()) {
        setError(
          'The saved wordbook could not be loaded. Your saved results are unchanged. Select Retry mistakes to try again when the connection is available.',
        );
      }
    } finally {
      if (mounted.current && generation === retryGeneration.current) {
        retryPreparingRef.current = false;
        setRetryPreparing(false);
      }
    }
  }

  const resumeParam = params.get('resume');
  const resumeId = resume?.id;
  const hasResults = Boolean(results);
  const recoverRef = useRef(recover);
  recoverRef.current = recover;
  useEffect(() => {
    if (
      resumeParam !== 'true' ||
      !localDrafts.ready ||
      !resumeId ||
      hasSession ||
      hasResults ||
      !fbBooted
    ) {
      return;
    }
    const identity = `${accountId()}:${resumeId}`;
    if (autoRecovery.current === identity) return;
    autoRecovery.current = identity;
    void recoverRef.current();
  }, [resumeParam, resumeId, hasSession, hasResults, fbBooted, localDrafts.ready]);

  const recordAudioListened = useCallback(
    (cardId: string) => {
      if (!sessionRef.current || sessionRef.current.mode !== 'audio') return;
      const next = updateVocabularySessionAnswer(sessionRef.current, cardId, 'Listened', {
        durationMs: getBoundedCardDurationMs(),
      });
      replaceSession(next);
    },
    [getBoundedCardDurationMs, replaceSession, sessionRef],
  );

  const startLoopCard = useCallback(
    (cursor: number) => {
      if (!sessionRef.current) return;
      startedAt.current = Date.now();
      cardShownAtRef.current = startedAt.current;
      replaceSession({ ...sessionRef.current, index: cursor });
    },
    [replaceSession, sessionRef],
  );

  return {
    resume,
    submissionOutcome,
    settingsOpen,
    setSettingsOpen,
    exitOpen,
    setExitOpen,
    incompleteOpen,
    setIncompleteOpen,
    saving,
    recovering,
    retryPreparing,
    error,
    storageError,
    resultFilter,
    setResultFilter,
    resultReturnTo,
    answered,
    flagged,
    count,
    locked,
    currentIndex,
    pageStart,
    visibleCards,
    resultRows,
    nextGroup,
    nextBatch,
    recent,
    resultsPlanStatus,
    retryResultsPlan,
    submissionPending: Boolean(pendingCommit.current),
    begin,
    recover,
    reloadSavedSession,
    retryLocalDraft,
    updateAnswer,
    finalizeAnswer,
    focusCard,
    advance,
    toggleFlag,
    revealHint,
    reportProduction,
    submit,
    savePreferences,
    exit,
    resetResults,
    discardResume,
    showRecentSession,
    registerAnswerField,
    pauseSession,
    handleWorkbenchKeyDown,
    retryMistakes,
    recordAudioListened,
    startLoopCard,
  };
}
