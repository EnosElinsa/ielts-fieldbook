import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useConfirmationDialog } from '../components/useConfirmationDialog';
import { buildAssessmentRequestWithVocabulary as buildAssessmentRequest } from '../domain/assessment';
import {
  completeReview,
  completeStoriesPlan,
  completeVocabularyPlan,
  ensureMockPlan,
  resolveError,
  reviewError,
  selectSpeakingTopic,
  selectWritingQuestion,
} from '../domain/plans';
import { buildSpeakingAssessmentRequest } from '../domain/speaking';
import { persistShape, type Attempt, type StudyState } from '../domain/state';
import { addStory, removeStory, updateStory } from '../domain/stories';
import { dateKey, wordCount } from '../domain/utils';
import { sessionSkill } from '../lib/format';
import { downloadFile, loadState } from '../storage';
import { accountId } from '../storage/remote';
import { DraftStatusContext, useDraftStatus } from './DraftStatusContext';
import { SignOutGuard } from './SignOutGuard';
import {
  ModalContext,
  useModal,
  type ModalName,
  type PendingAttempt,
  type PendingBackup,
  type VocabularySeed,
} from './ModalContext';
import { SyncStatusContext, useSyncStatus } from './SyncStatusContext';
import { ToastContext, useToast, type ToastAction, type ToastOptions } from './ToastContext';
import { useFieldbookDraftsAndAttempts } from './useFieldbookDraftsAndAttempts';
import { FALLBACK_QUESTIONS, useFieldbookModules } from './useFieldbookModules';
import { useFieldbookPersistence } from './useFieldbookPersistence';
import { useFieldbookPlanning, type VocabPlanUiBridge } from './useFieldbookPlanning';
import { useFieldbookVocabularyActions } from './useFieldbookVocabularyActions';

export { useToast, useModal, useDraftStatus, useSyncStatus };

export type FieldbookContextValue = ReturnType<typeof useFieldbookValue>['combinedValue'];
type FieldbookCoreContextValue = ReturnType<typeof useFieldbookValue>['coreValue'];

export const FieldbookContext = createContext<FieldbookContextValue | null>(null);
const FieldbookCoreContext = createContext<FieldbookCoreContextValue | null>(null);
const NULL_FIELDBOOK_CONTEXT = createContext<FieldbookContextValue | null>(null);

function useFieldbookValue() {
  const navigate = useNavigate();
  const accountLocation = useLocation();
  const latestAccountLocation = useRef(accountLocation);
  latestAccountLocation.current = accountLocation;
  const accountRoute = accountLocation.pathname;

  const [state, setState] = useState<StudyState>(() => loadState());
  const stateRef = useRef(state);
  stateRef.current = state;

  const [toastMessage, setToastMessage] = useState('');
  const [toastAction, setToastAction] = useState<ToastAction | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [toastRevision, setToastRevision] = useState(0);
  const toastTimer = useRef<number | null>(null);

  const [modal, setModal] = useState<ModalName>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState(() => {
    const s = loadState();
    return String((s.questions[0] || FALLBACK_QUESTIONS[0]).id);
  });
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [pendingAttempt, setPendingAttempt] = useState<PendingAttempt | null>(null);
  const pendingAttemptRef = useRef<PendingAttempt | null>(null);
  pendingAttemptRef.current = pendingAttempt;
  const [pendingBackup, setPendingBackup] = useState<PendingBackup | null>(null);
  const [viewedSession, setViewedSessionState] = useState<Attempt | null>(null);
  const setViewedSession = useCallback(
    (value: Attempt | (Partial<Attempt> & { id: string; name: string }) | null) =>
      setViewedSessionState(value as Attempt | null),
    [],
  );
  const [editingVocabularyId, setEditingVocabularyId] = useState<string | null>(null);
  const [vocabularySeed, setVocabularySeed] = useState<VocabularySeed | null>(null);
  const [editingStoryId, setEditingStoryId] = useState<string | null>(null);
  const [storyPresetTopicIds, setStoryPresetTopicIds] = useState<string[]>([]);

  const [booted, setBooted] = useState(false);
  const bootedRef = useRef(false);
  bootedRef.current = booted;
  const [plansRevision, setPlansRevision] = useState(0);
  const hydratedCollections = useRef(new Set<string>());
  const loadEpoch = useRef(0);
  const completingAttempt = useRef(false);
  const alive = useRef(true);

  const { confirm: confirmReplacement, dialog: confirmationDialog } = useConfirmationDialog(
    `${accountId()}:${accountRoute}`,
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const toast = useCallback((message: string, options?: ToastOptions) => {
    setToastMessage(message);
    setToastAction(options?.action ?? null);
    setToastVisible(true);
    setToastRevision(value => value + 1);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastVisible(false), 2600);
  }, []);

  const clearToast = useCallback(() => {
    if (toastTimer.current) {
      window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    setToastVisible(false);
    setToastAction(null);
  }, []);

  const openModal = useCallback((name: string | null) => setModal((name ?? null) as ModalName), []);
  const closeModal = useCallback(() => {
    if (!completingAttempt.current) setModal(null);
  }, []);

  const refreshPlanningStateRef = useRef<() => Promise<unknown>>(() => Promise.resolve(null));
  const vocabUiRef = useRef<VocabPlanUiBridge | null>(null);

  const persistence = useFieldbookPersistence({
    state,
    setState,
    stateRef,
    bootedRef,
    loadEpoch,
    alive,
    completingAttempt,
    hydratedCollections,
    setPlansRevision,
    refreshPlanningStateRef,
  });

  const modules = useFieldbookModules({
    setState,
    stateRef,
    booted,
    setBooted,
    loadEpoch,
    alive,
    hydratedCollections,
    setPlansRevision,
    setSelectedQuestionId,
    setSelectedTopicId,
    latestAccountLocation,
    navigate,
    toast,
    persistence,
  });
  refreshPlanningStateRef.current = modules.refreshPlanningState;

  const draftsAndAttempts = useFieldbookDraftsAndAttempts({
    state,
    setState,
    stateRef,
    loadEpoch,
    alive,
    completingAttempt,
    latestAccountLocation,
    navigate,
    toast,
    openModal,
    closeModal,
    pendingAttemptRef,
    setPendingAttempt,
    confirmReplacement,
    selectedQuestionId,
    setSelectedQuestionId,
    selectedTopicId,
    setSelectedTopicId,
    ensureAccountModule: modules.ensureAccountModule,
    ensureCompleteAccount: modules.ensureCompleteAccount,
    ensureQuestionBank: modules.ensureQuestionBank,
    refreshPlanningState: modules.refreshPlanningState,
    persistence,
  });

  const planning = useFieldbookPlanning({
    state,
    setState,
    stateRef,
    loadEpoch,
    alive,
    completingAttempt,
    latestAccountLocation,
    navigate,
    toast,
    plansRevision,
    setPlansRevision,
    bankStatus: modules.bankStatus,
    ensureAccountModule: modules.ensureAccountModule,
    ensureQuestionBank: modules.ensureQuestionBank,
    loadVocabularyCatalog: modules.loadVocabularyCatalog,
    persistence,
    draftsAndAttempts,
    vocabUiRef,
  });

  const vocabularyActions = useFieldbookVocabularyActions({
    setState,
    stateRef,
    loadEpoch,
    alive,
    completingAttempt,
    ensureAccountModule: modules.ensureAccountModule,
    refreshPlanningState: modules.refreshPlanningState,
    mutatePlans: planning.mutatePlans,
    planningErrorCodeRef: planning.planningErrorCodeRef,
    studySettingsErrorRef: planning.studySettingsErrorRef,
    studySettingsErrorCodeRef: planning.studySettingsErrorCodeRef,
    setStudySettingsError: planning.setStudySettingsError,
    persistence,
  });
  vocabUiRef.current = {
    setVocabularyDueOnly: vocabularyActions.setVocabularyDueOnly,
    setVocabularyDueAtVisit: vocabularyActions.setVocabularyDueAtVisit,
  };

  const completeReviewAction = useCallback(
    (
      draft: Parameters<typeof completeReview>[0],
      details?: Parameters<typeof completeReview>[1],
    ) => completeReview(draft, details),
    [],
  );

  const {
    moduleStatus,
    bankStatus,
    bankErrors,
    ensureAccountModule,
    ensureCompleteAccount,
    ensureQuestionBank,
    ensureSpeakingSample,
    ensureVocabularySession,
    hasPreparedVocabularyScope,
    loadVocabularyHistoryPage,
    loadPlanningHistoryPage,
    ensurePlanningRows,
    refreshPlanningState,
    loadVocabularyCatalog,
    vocabularyCatalogRevision,
  } = modules;

  const {
    studySettingsError,
    getStudySettingsError,
    getStudySettingsErrorCode,
    getPlanningErrorCode,
    activeSkill,
    setSkill,
    startPlan,
    mutatePlans,
    saveBacklogPreview,
    changePlan,
    refreshUnifiedPlans,
    ensurePlansForSkill,
    saveStudySettings,
  } = planning;

  const {
    loadError,
    recoveryDrafts,
    getRecoveryVersions,
    retryLoad,
    resolveDraftRecovery,
    persist,
    persistNow,
    commitExamSectionExpansion,
    scheduleDraftPersist,
    flushDraftPersist,
    draftStatuses,
    draftRevision,
    draftSaveStatus,
    saveStatus,
    saveFailed,
    saveFailureMessage,
    online,
    retryPendingSave,
  } = persistence;

  const {
    importFeedback,
    openFeedbackImport,
    toggleFavorite,
    startTargetedPractice,
    selectedQuestion,
    chooseQuestion,
    selectedTopic,
    deskPart,
    setDeskPart,
    questionIndex,
    setQuestionIndex,
    activeDeskMode,
    setActiveDeskMode,
    currentDeskMode,
    standaloneWriting,
    writingQuestionUnavailable,
    checklistToastNeeded,
    setChecklistToastNeeded,
    setWritingDraft,
    setSpeakingDraft,
    startSpeakingPractice,
    saveAttempt,
    writingDraft,
    speakingDraft,
  } = draftsAndAttempts;

  const {
    vocabularyDueOnly,
    setVocabularyDueOnly,
    vocabularyDueAtVisit,
    setVocabularyDueAtVisit,
    revealedVocabulary,
    setRevealedVocabulary,
    persistVocabularyImport,
    persistVocabularySession,
    saveVocabularyLearning,
    saveVocabularyStatus,
    saveVocabularyEntry,
    collectVocabularyEntry,
    saveVocabularyStatuses,
    saveVocabularyPreferences,
  } = vocabularyActions;

  const coreValue = useMemo(
    () => ({
      state,
      setState,
      stateRef,
      booted,
      plansRevision,
      moduleStatus,
      bankStatus,
      bankErrors,
      ensureAccountModule,
      ensureCompleteAccount,
      ensureQuestionBank,
      ensureSpeakingSample,
      ensureVocabularySession,
      hasPreparedVocabularyScope,
      loadVocabularyHistoryPage,
      loadPlanningHistoryPage,
      ensurePlanningRows,
      refreshPlanningState,
      studySettingsError,
      getStudySettingsError,
      getStudySettingsErrorCode,
      getPlanningErrorCode,
      loadError,
      recoveryDrafts,
      getRecoveryVersions,
      retryLoad,
      resolveDraftRecovery,
      importFeedback,
      openFeedbackImport,
      toggleFavorite,
      startTargetedPractice,
      toast,
      toastAction,
      clearToast,
      persist,
      persistNow,
      commitExamSectionExpansion,
      scheduleDraftPersist,
      flushDraftPersist,
      activeSkill,
      setSkill,
      selectedQuestion,
      selectedQuestionId,
      setSelectedQuestionId,
      chooseQuestion,
      selectedTopic,
      selectedTopicId,
      setSelectedTopicId,
      deskPart,
      setDeskPart,
      questionIndex,
      setQuestionIndex,
      activeDeskMode,
      setActiveDeskMode,
      currentDeskMode,
      standaloneWriting,
      writingQuestionUnavailable,
      openModal,
      closeModal,
      setPendingAttempt,
      setPendingBackup,
      setViewedSession,
      setEditingVocabularyId,
      setVocabularySeed,
      setEditingStoryId,
      setStoryPresetTopicIds,
      vocabularyDueOnly,
      setVocabularyDueOnly,
      vocabularyDueAtVisit,
      setVocabularyDueAtVisit,
      revealedVocabulary,
      setRevealedVocabulary,
      checklistToastNeeded,
      setChecklistToastNeeded,
      setWritingDraft,
      setSpeakingDraft,
      startPlan,
      mutatePlans,
      saveBacklogPreview,
      changePlan,
      ensureUnifiedPlans: refreshUnifiedPlans,
      startSpeakingPractice,
      saveAttempt,
      ensurePlansForSkill,
      writingDraft,
      speakingDraft,
      wordCount,
      FALLBACK_QUESTIONS,
      navigate,
      downloadFile,
      persistShape,
      dateKey,
      persistVocabularyImport,
      persistVocabularySession,
      saveVocabularyLearning,
      saveVocabularyStatus,
      saveVocabularyEntry,
      collectVocabularyEntry,
      saveVocabularyStatuses,
      saveVocabularyPreferences,
      saveStudySettings,
      loadVocabularyCatalog,
      vocabularyCatalogRevision,
      addStory,
      updateStory,
      removeStory,
      completeStoriesPlan,
      completeVocabularyPlan,
      completeReview: completeReviewAction,
      reviewError,
      resolveError,
      selectWritingQuestion,
      selectSpeakingTopic,
      ensureMockPlan,
      buildAssessmentRequest,
      buildSpeakingAssessmentRequest,
      sessionSkill,
    }),
    [
      activeDeskMode,
      activeSkill,
      bankErrors,
      bankStatus,
      booted,
      changePlan,
      checklistToastNeeded,
      chooseQuestion,
      clearToast,
      closeModal,
      collectVocabularyEntry,
      commitExamSectionExpansion,
      completeReviewAction,
      currentDeskMode,
      deskPart,
      ensureAccountModule,
      ensureCompleteAccount,
      ensurePlansForSkill,
      ensurePlanningRows,
      ensureQuestionBank,
      ensureSpeakingSample,
      ensureVocabularySession,
      flushDraftPersist,
      getPlanningErrorCode,
      getStudySettingsError,
      getStudySettingsErrorCode,
      hasPreparedVocabularyScope,
      importFeedback,
      loadError,
      loadPlanningHistoryPage,
      loadVocabularyCatalog,
      loadVocabularyHistoryPage,
      moduleStatus,
      mutatePlans,
      navigate,
      openFeedbackImport,
      openModal,
      persist,
      persistNow,
      persistVocabularyImport,
      persistVocabularySession,
      plansRevision,
      questionIndex,
      recoveryDrafts,
      getRecoveryVersions,
      refreshPlanningState,
      refreshUnifiedPlans,
      resolveDraftRecovery,
      retryLoad,
      revealedVocabulary,
      saveAttempt,
      saveBacklogPreview,
      saveStudySettings,
      saveVocabularyEntry,
      saveVocabularyLearning,
      saveVocabularyPreferences,
      saveVocabularyStatus,
      saveVocabularyStatuses,
      scheduleDraftPersist,
      selectedQuestion,
      selectedQuestionId,
      selectedTopic,
      selectedTopicId,
      setChecklistToastNeeded,
      setDeskPart,
      setQuestionIndex,
      setActiveDeskMode,
      setRevealedVocabulary,
      setSkill,
      setSpeakingDraft,
      setViewedSession,
      setVocabularyDueAtVisit,
      setVocabularyDueOnly,
      setWritingDraft,
      speakingDraft,
      standaloneWriting,
      writingQuestionUnavailable,
      startPlan,
      startSpeakingPractice,
      startTargetedPractice,
      state,
      studySettingsError,
      toast,
      toastAction,
      toggleFavorite,
      vocabularyCatalogRevision,
      vocabularyDueAtVisit,
      vocabularyDueOnly,
      writingDraft,
    ],
  );

  const toastValue = useMemo(
    () => ({ toastMessage, toastVisible, toastRevision, toastAction, toast, clearToast }),
    [toastMessage, toastVisible, toastRevision, toastAction, toast, clearToast],
  );

  const modalValue = useMemo(
    () => ({
      modal,
      openModal,
      closeModal,
      pendingAttempt,
      setPendingAttempt,
      pendingBackup,
      setPendingBackup,
      viewedSession,
      setViewedSession,
      editingVocabularyId,
      setEditingVocabularyId,
      vocabularySeed,
      setVocabularySeed,
      editingStoryId,
      setEditingStoryId,
      storyPresetTopicIds,
      setStoryPresetTopicIds,
    }),
    [
      modal,
      openModal,
      closeModal,
      pendingAttempt,
      pendingBackup,
      viewedSession,
      setViewedSession,
      editingVocabularyId,
      vocabularySeed,
      editingStoryId,
      storyPresetTopicIds,
    ],
  );

  const draftStatusValue = useMemo(
    () => ({ draftStatuses, draftRevision, draftSaveStatus }),
    [draftStatuses, draftRevision, draftSaveStatus],
  );

  const syncStatusValue = useMemo(
    () => ({ saveStatus, saveFailed, saveFailureMessage, online, retryPendingSave }),
    [saveStatus, saveFailed, saveFailureMessage, online, retryPendingSave],
  );

  const combinedValue = useMemo(
    () => ({
      ...coreValue,
      ...toastValue,
      ...modalValue,
      ...draftStatusValue,
      ...syncStatusValue,
    }),
    [coreValue, toastValue, modalValue, draftStatusValue, syncStatusValue],
  );

  return {
    coreValue,
    toastValue,
    modalValue,
    draftStatusValue,
    syncStatusValue,
    combinedValue,
    confirmationDialog,
    confirmDrafts: persistence.confirmDrafts,
  };
}

export function FieldbookProvider({ children }: { children: ReactNode }) {
  const {
    coreValue,
    toastValue,
    modalValue,
    draftStatusValue,
    syncStatusValue,
    combinedValue,
    confirmationDialog,
    confirmDrafts,
  } = useFieldbookValue();
  return (
    <FieldbookCoreContext.Provider value={coreValue}>
      <ToastContext.Provider value={toastValue}>
        <ModalContext.Provider value={modalValue}>
          <DraftStatusContext.Provider value={draftStatusValue}>
            <SyncStatusContext.Provider value={syncStatusValue}>
              <FieldbookContext.Provider value={combinedValue}>
                <SignOutGuard confirmDrafts={confirmDrafts} drafts={() => coreValue.stateRef.current.drafts}>
                  {children}
                </SignOutGuard>
                {confirmationDialog}
              </FieldbookContext.Provider>
            </SyncStatusContext.Provider>
          </DraftStatusContext.Provider>
        </ModalContext.Provider>
      </ToastContext.Provider>
    </FieldbookCoreContext.Provider>
  );
}

export function useFieldbookCore() {
  const core = useContext(FieldbookCoreContext);
  const fallback = useContext(core ? NULL_FIELDBOOK_CONTEXT : FieldbookContext);
  if (core) return core;
  if (!fallback) throw new Error('useFieldbookCore requires FieldbookProvider');
  return fallback;
}

export function useFieldbook() {
  const ctx = useContext(FieldbookContext);
  if (!ctx) throw new Error('useFieldbook requires FieldbookProvider');
  return ctx;
}
