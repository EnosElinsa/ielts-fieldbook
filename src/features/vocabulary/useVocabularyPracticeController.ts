import { useCallback, useRef, useState } from 'react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';
import { accountId } from '../../storage/remote';
import type { ReviewCard } from '../../domain/vocabulary';
import type { buildVocabularySessionCommit, VocabularyPracticeSession } from '../../domain/vocabulary/session';
import { useVocabularyLocalDrafts } from './useVocabularyLocalDrafts';
import { usePracticeAudioLoop, type PracticeAudioCallbacks } from './usePracticeAudioLoop';
import { usePracticeQueueSelection } from './usePracticeQueueSelection';
import { usePracticeSessionLifecycle } from './usePracticeSessionLifecycle';

type Session = VocabularyPracticeSession;
type Prepared = ReturnType<typeof buildVocabularySessionCommit>;
type SessionLog = Prepared['sessionRecord'];

export function useVocabularyPracticeController() {
  const fb = useCoreFieldbook();
  const owner = useRef(accountId());
  const mounted = useRef(true);
  const owned = useCallback(() => mounted.current && owner.current === accountId(), []);

  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const [cards, setCards] = useState<ReviewCard[]>([]);
  const cardsRef = useRef<ReviewCard[]>([]);
  const [results, setResults] = useState<SessionLog | null>(null);
  const resultsRef = useRef<SessionLog | null>(null);
  cardsRef.current = cards;
  resultsRef.current = results;

  const localDrafts = useVocabularyLocalDrafts(accountId());
  const localDraftsRef = useRef(localDrafts);
  localDraftsRef.current = localDrafts;

  const audioCallbacksRef = useRef<PracticeAudioCallbacks>({
    onAudioListened: () => {},
    onLoopCardStart: () => {},
  });
  const modeAudioResetRef = useRef<() => void>(() => {});

  const queueSelection = usePracticeQueueSelection({
    fb,
    hasSession: Boolean(session),
    hasResults: Boolean(results),
    sessionRef,
    localDraftsReady: localDrafts.ready,
    onModeChanged: () => modeAudioResetRef.current(),
  });

  const audioLoop = usePracticeAudioLoop({
    owned,
    session,
    sessionRef,
    cardsRef,
    preferences: queueSelection.preferences,
    preferencesRef: queueSelection.preferencesRef,
    currentIndex: session?.index || 0,
    callbacksRef: audioCallbacksRef,
  });
  modeAudioResetRef.current = () => audioLoop.setAudioStatus('');

  const lifecycle = usePracticeSessionLifecycle({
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
  });

  audioCallbacksRef.current = {
    onAudioListened: lifecycle.recordAudioListened,
    onLoopCardStart: lifecycle.startLoopCard,
  };

  return {
    state: fb.state,
    filter: queueSelection.filter,
    study: queueSelection.study,
    explicitEntry: queueSelection.explicitEntry,
    focusedPractice: queueSelection.focusedPractice,
    preferences: queueSelection.preferences,
    setPreferences: queueSelection.setPreferences,
    mode: queueSelection.mode,
    bookId: queueSelection.bookId,
    setBook: queueSelection.setBook,
    unitId: queueSelection.unitId,
    setUnit: queueSelection.setUnit,
    sourceType: queueSelection.sourceType,
    setSource: queueSelection.setSource,
    skill: queueSelection.skill,
    setSkill: queueSelection.setSkill,
    dimension: queueSelection.dimension,
    setDimension: queueSelection.setDimension,
    dueOnly: queueSelection.dueOnly,
    setDue: queueSelection.setDue,
    wrongOnly: queueSelection.wrongOnly,
    setWrong: queueSelection.setWrong,
    session,
    cards,
    resume: lifecycle.resume,
    results,
    submissionOutcome: lifecycle.submissionOutcome,
    localDrafts,
    availableQueue: queueSelection.availableQueue,
    customCardIds: queueSelection.customCardIds,
    setCustomCardIds: queueSelection.setCustomCardIds,
    settingsOpen: lifecycle.settingsOpen,
    setSettingsOpen: lifecycle.setSettingsOpen,
    exitOpen: lifecycle.exitOpen,
    setExitOpen: lifecycle.setExitOpen,
    incompleteOpen: lifecycle.incompleteOpen,
    setIncompleteOpen: lifecycle.setIncompleteOpen,
    boundVocabularyPlan: queueSelection.boundVocabularyPlan,
    planRequested: queueSelection.params.has('planId'),
    origin: queueSelection.back,
    planFailure: queueSelection.planFailure,
    saving: lifecycle.saving,
    recovering: lifecycle.recovering,
    retryPreparing: lifecycle.retryPreparing,
    error: lifecycle.error,
    audioStatus: audioLoop.audioStatus,
    audioBusy: audioLoop.audioBusy,
    audioNeedsChoice: audioLoop.audioNeedsChoice,
    looping: audioLoop.looping,
    storageError: lifecycle.storageError,
    catalogStatus: queueSelection.catalogStatus,
    resultFilter: lifecycle.resultFilter,
    setResultFilter: lifecycle.setResultFilter,
    resultReturnTo: lifecycle.resultReturnTo,
    queue: queueSelection.queue,
    unitQueue: queueSelection.unitQueue,
    groupModes: queueSelection.groupModes,
    modeNotice: queueSelection.modeNotice,
    books: queueSelection.books,
    units: queueSelection.units,
    selectedUnit: queueSelection.selectedUnit,
    selectedBook: queueSelection.selectedBook,
    chapter: queueSelection.chapter,
    catalogReady: queueSelection.catalogReady,
    leafUnits: queueSelection.leafUnits,
    studyReady: queueSelection.studyReady,
    answered: lifecycle.answered,
    flagged: lifecycle.flagged,
    count: lifecycle.count,
    locked: lifecycle.locked,
    currentIndex: lifecycle.currentIndex,
    pageStart: lifecycle.pageStart,
    visibleCards: lifecycle.visibleCards,
    resultRows: lifecycle.resultRows,
    nextGroup: lifecycle.nextGroup,
    nextBatch: lifecycle.nextBatch,
    batchRequest: queueSelection.batchRequest,
    learningBatch: queueSelection.learningBatch,
    plannedReview: queueSelection.plannedReview,
    recent: lifecycle.recent,
    boundAssessmentMode: queueSelection.boundAssessmentMode,
    setReviewPreset: queueSelection.setReviewPreset,
    changeFilter: queueSelection.changeFilter,
    changeMode: queueSelection.changeMode,
    playCard: audioLoop.playCard,
    begin: lifecycle.begin,
    recover: lifecycle.recover,
    reloadSavedSession: lifecycle.reloadSavedSession,
    retryLocalDraft: lifecycle.retryLocalDraft,
    updateAnswer: lifecycle.updateAnswer,
    finalizeAnswer: lifecycle.finalizeAnswer,
    focusCard: lifecycle.focusCard,
    advance: lifecycle.advance,
    toggleFlag: lifecycle.toggleFlag,
    revealHint: lifecycle.revealHint,
    reportProduction: lifecycle.reportProduction,
    submit: lifecycle.submit,
    savePreferences: lifecycle.savePreferences,
    exit: lifecycle.exit,
    resetResults: lifecycle.resetResults,
    discardResume: lifecycle.discardResume,
    showRecentSession: lifecycle.showRecentSession,
    retryCatalog: queueSelection.retryCatalog,
    registerAnswerField: lifecycle.registerAnswerField,
    pauseSession: lifecycle.pauseSession,
    replayCard: audioLoop.replayCard,
    toggleCurrentAudio: audioLoop.toggleCurrentAudio,
    toggleAudioLoop: audioLoop.toggleAudioLoop,
    handleWorkbenchKeyDown: lifecycle.handleWorkbenchKeyDown,
    retryMistakes: lifecycle.retryMistakes,
    resultsPlanStatus: lifecycle.resultsPlanStatus,
    retryResultsPlan: lifecycle.retryResultsPlan,
    vocabularyCatalogRevision: fb.vocabularyCatalogRevision,
    submissionPending: lifecycle.submissionPending,
    earlyReview: queueSelection.earlyReview,
  };
}

export type VocabularyPracticeController = ReturnType<typeof useVocabularyPracticeController>;
