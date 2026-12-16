// @ts-nocheck
import { requestTimeout } from '../lib/requestTimeout';
import { timeOperation } from '../lib/performanceTelemetry';
import { yieldForLargeData } from '../lib/yieldToBrowser';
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
import { useNavigate, useLocation } from 'react-router-dom';
import { navigateWithPracticeGuard } from '../lib/practiceNavigation';
import {
  STATE_VERSION,
  createAttempt,
  draftText,
  normalizeDraft,
  persistShape,
} from '../domain/state';
import {
  bindSpeakingPlan,
  completePlan,
  completePlanIfMatched,
  completeReview,
  completeStoriesPlan,
  completeVocabularyPlan,
  ensureMockPlan,
  errorReviewSatisfied,
  resolveError,
  reviewError,
  selectSpeakingTopic,
  selectWritingQuestion,
  startPlan as domainStartPlan,
} from '../domain/plans';
import { addStory, removeStory, updateStory } from '../domain/stories';
import { dateKey, wordCount } from '../domain/utils';
import { dayBudget, normalizePlanning } from '../domain/planningPreferences';
import { buildAssessmentRequestWithVocabulary as buildAssessmentRequest } from '../domain/assessment';
import { buildSpeakingAssessmentRequest, speakingPrompts, speakingResponseDraft, updateSpeakingResponse } from '../domain/speaking';
import { downloadFile, hydrateState, loadState, saveState, saveVocabularyImport, saveVocabularySession, loadVocabularyCatalog as readVocabularyCatalog, ensureAccountModule as readAccountModule, ensureCompleteAccount as readCompleteAccount, getCollectionStatuses, ensureQuestionBank as readQuestionBank, ensureSpeakingSample as readSpeakingSample } from '../storage';
import { ACCOUNT_MODULES } from '../storage/accountModules';
import * as remoteModule from '../storage/remote';
import { loadVocabularyHistoryPage, loadVocabularySession, refreshPlanningState as readPlanningState, loadPlanningHistoryPage as readPlanningHistoryPage, loadPlanningRows, rememberPlanningRows, accountId } from '../storage/remote';
import { subscribeQuestionBank } from '../storage';
import type { VocabularyEntry, VocabularySkill, VocabularySource } from '../domain/vocabulary';
import { vocabularySourceKey } from '../domain/vocabulary/sources';
import { normalizeVocabularyPreferences } from '../domain/vocabulary/preferences';
import { clearVocabularyDraft, readVocabularyDraft } from '../storage/vocabularyDrafts';
import { useConfirmationDialog } from '../components/useConfirmationDialog';
import { loadExamCatalog, loadExamSections } from '../storage/examCatalog';
import { sectionQuestionCount, sectionQuestionsComplete } from '../domain/exam/integrity';
import { questionSlotCount } from '../domain/exam/questionSlots';
import type { ExamAttempt } from '../domain/exam/types';
import { isVocabularySessionSelection } from '../domain/vocabulary/selectionGuard';
import { vocabularyForwardState } from '../features/vocabulary/VocabularyRouteLink';
import { safeExamReturn, withExamReturn } from '../lib/examNavigation';
import { safeVocabularyReturn, rememberVocabularyPosition } from '../features/vocabulary/vocabularyNavigation';
import { studySourceUrl } from '../lib/studyNavigation';
import { captureReceptiveCompletion, completeReceptivePlanIfMatched, receptivePlanPath, isListeningCheckPlan } from '../lib/receptivePlans';
import { normalizeVocabularyIdentities } from '../domain/vocabulary/identities';
import { sessionSkill, speakingKinds } from '../lib/format';
import { attemptSections } from '../domain/desk';
import { captureDraftRecovery, differentDrafts, discardDraftRecovery, readDraftRecovery, writeDraftRecovery, writeDraftRecoveryEntry, type DraftRecoveryVersions } from '../storage/recovery';
import { deletePendingAudio } from '../storage/pendingAudio';
import { ToastContext, useToast, type ToastAction, type ToastOptions } from './ToastContext';
import { ModalContext, useModal, type ModalName } from './ModalContext';
import { DraftStatusContext, useDraftStatus } from './DraftStatusContext';
import { SyncStatusContext, useSyncStatus } from './SyncStatusContext';

export { useToast, useModal, useDraftStatus, useSyncStatus };

const vocabularyLists = ACCOUNT_MODULES.vocabulary;

function inferredDeskMode(plan: any) {
  if (plan && plan.deskMode) return plan.deskMode;
  const blob = `${(plan && plan.title) || ''}${(plan && plan.description) || ''}`;
  if (plan && plan.kind === 'speaking-p2' && /不看提纲|no notes/i.test(blob)) return 'speak-blind';
  if (/读图|Read the chart|Overview/i.test(blob)) return 'overview';
  if (/提纲|审题|\bPlan\b/i.test(blob)) return 'outline';
  if (/比较|Compare/i.test(blob)) return 'compare';
  if (/主体段|\bBody\b/i.test(blob)) return 'body';
  if (/限时|Timed/i.test(blob)) return 'timed';
  return 'full';
}

function planMatchesSkill(plan: any, activeSkill: string) {
  if (!plan) return false;
  if (String(plan.kind).startsWith('reading')) return activeSkill === 'reading';
  if (String(plan.kind).startsWith('listening')) return activeSkill === 'listening';
  if (activeSkill === 'reading' || activeSkill === 'listening') return false;
  if (plan.kind === 'review' || plan.kind === 'vocabulary') return true;
  if (plan.kind === 'writing-mock') return activeSkill === 'writing';
  if (plan.kind === 'speaking-mock') return activeSkill === 'speaking';
  if (activeSkill === 'speaking') return speakingKinds().includes(plan.kind);
  return !speakingKinds().includes(plan.kind);
}

function selectedStudySkills(settings: any) {
  if (Array.isArray(settings.skills)) return ['writing', 'speaking', 'reading', 'listening'].filter(skill => settings.skills.includes(skill));
  return ['writing', 'speaking', 'reading', 'listening'].includes(settings.skillMix) ? [settings.skillMix] : ['writing', 'speaking', 'reading', 'listening'];
}

function planningSettingsKey(settings: any) {
  return JSON.stringify([3, settings.days, dayBudget(settings).daily, normalizePlanning(settings.planning, settings.dailyMinutes), selectedStudySkills(settings), settings.focus, settings.speakingFocus, settings.vocabulary?.learningBatchSize || 10, settings.vocabulary?.mode || 'dictation']);
}

function compareStudyPlans(a: any, b: any) {
  return String(a.dateKey).localeCompare(String(b.dateKey)) || (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.id).localeCompare(String(b.id));
}

const fallbackCloneCollections = <T extends Record<string, any>>(state: T, collections: readonly string[]): T => {
  const next = Object.defineProperties(
    Object.create(Object.getPrototypeOf(state)),
    Object.getOwnPropertyDescriptors(state),
  ) as T;
  for (const key of collections) {
    if (Object.prototype.hasOwnProperty.call(state, key)) {
      Object.defineProperty(next, key, {
        value: structuredClone(state[key]),
        writable: true,
        enumerable: true,
        configurable: true,
      });
    }
  }
  return next;
};

const cloneScope = <T extends Record<string, any>>(state: T, collections: readonly string[]): T => {
  let remoteClone: typeof remoteModule.cloneCollections | undefined;
  try {
    remoteClone = 'cloneCollections' in remoteModule ? remoteModule.cloneCollections : undefined;
  } catch {
    remoteClone = undefined;
  }
  return (remoteClone ?? fallbackCloneCollections)(state, collections);
};

const classifyError = (error: unknown): remoteModule.SaveErrorDetail => {
  try {
    if ('classifySaveError' in remoteModule && typeof remoteModule.classifySaveError === 'function') {
      return remoteModule.classifySaveError(error);
    }
  } catch {
    /* fallback below */
  }
  const source = (error && typeof error === 'object' ? error : {}) as Record<string, unknown>;
  const code = String(source.code || '');
  const status = Number(source.status || 0);
  const message = error instanceof Error ? error.message : String(source.message ?? (typeof error === 'string' ? error : ''));
  if (code === 'SETTINGS_CONFLICT') return { code: 'SETTINGS_CONFLICT', message };
  if (code === 'PT409' || code === '40001' || status === 409 || code === 'PLANNING_CONFLICT' || /Planning baseline conflict|changed on another device|baseline conflict/i.test(message)) {
    return { code: 'PLANNING_CONFLICT', message };
  }
  if (/Sign in|not loaded|session.*expired|jwt/i.test(message) || ['PGRST301', 'PGRST302', 'PGRST303'].includes(code) || status === 401 || code === '42501' || status === 403) {
    return { code: 'AUTH_EXPIRED', message };
  }
  if (globalThis.navigator?.onLine === false || /\boffline\b/i.test(message)) {
    return { code: 'OFFLINE', message };
  }
  if (code === '57014' || /fetch|network|timeout|connection|abort/i.test(message)) {
    return { code: 'NETWORK', message };
  }
  return { code: 'UNKNOWN', message };
};

const FALLBACK_QUESTIONS = [
  {
    id: '1342',
    type: '1',
    name: 'C21T1 line graph',
    format: 'line graph',
    prompt:
      'The graph below gives information about the number of jobs in four sectors of the economy in the US between 1960 and 2020. Summarise the information by selecting and reporting the main features, and make comparisons where relevant.',
    image: 'question-assets/1342.png',
    source: 'https://www.ieltscb.com/WriteQuestion/getPartWriteInfo?paper_id=159&chapters_id=1342',
  },
];

type FieldbookContextValue = ReturnType<typeof useFieldbookValue>['combinedValue'];
type FieldbookCoreContextValue = ReturnType<typeof useFieldbookValue>['coreValue'];

const FieldbookContext = createContext<FieldbookContextValue | null>(null);
const FieldbookCoreContext = createContext<FieldbookCoreContextValue | null>(null);

function useFieldbookValue() {
  const navigate = useNavigate();
  const accountLocation = useLocation();
  const latestAccountLocation = useRef(accountLocation);
  latestAccountLocation.current = accountLocation;
  const accountRoute = accountLocation.pathname;
  const [state, setState] = useState(() => loadState());
  const [toastMessage, setToastMessage] = useState('');
  const [toastAction, setToastAction] = useState<ToastAction | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [toastRevision, setToastRevision] = useState(0);
  const toastTimer = useRef<number | null>(null);
  const draftTimer = useRef<number | null>(null);
  const [modal, setModal] = useState<ModalName>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState(() => {
    const s = loadState();
    return String((s.questions[0] || FALLBACK_QUESTIONS[0]).id);
  });
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [deskPartOverride, setDeskPart] = useState<string | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [activeDeskMode, setActiveDeskMode] = useState<string | null>(null);
  const [vocabularyDueOnly, setVocabularyDueOnly] = useState(false);
  const [vocabularyDueAtVisit, setVocabularyDueAtVisit] = useState(0);
  const [revealedVocabulary, setRevealedVocabulary] = useState<Record<string, boolean>>({});
  const [pendingAttempt, setPendingAttempt] = useState<any>(null);
  const pendingAttemptRef = useRef<any>(null);
  pendingAttemptRef.current = pendingAttempt;
  const [pendingBackup, setPendingBackup] = useState<any>(null);
  const [viewedSession, setViewedSession] = useState<any>(null);
  const [editingVocabularyId, setEditingVocabularyId] = useState<string | null>(null);
  const [vocabularySeed, setVocabularySeed] = useState<(Partial<VocabularyEntry> & { skill?: VocabularySkill; sourceId?: string; sourceType?: VocabularySource['type']; context?: string; sessionId?: string; source?: string }) | null>(null);
  const [editingStoryId, setEditingStoryId] = useState<string | null>(null);
  const [storyPresetTopicIds, setStoryPresetTopicIds] = useState<string[]>([]);
  const [checklistToastNeeded, setChecklistToastNeeded] = useState(false);
  const [booted, setBooted] = useState(false);
  const bootedRef = useRef(false);
  bootedRef.current = booted;
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [saveFailed, setSaveFailed] = useState(false);
  const saveFailedRef = useRef(false);
  saveFailedRef.current = saveFailed;
  const [saveFailureMessage, setSaveFailureMessage] = useState('');
  const [studySettingsError, setStudySettingsError] = useState('');
  const studySettingsErrorRef = useRef('');
  const studySettingsErrorCodeRef = useRef<remoteModule.SaveErrorCode | null>(null);
  const planningErrorCodeRef = useRef<remoteModule.SaveErrorCode | null>(null);
  const [saveStatus, setSaveStatus] = useState('saved');
  const saveStatusRef = useRef('saved');
  saveStatusRef.current = saveStatus;
  const reconnectFlushRef = useRef(false);
  const [draftStatuses, setDraftStatuses] = useState({});
  const draftStatusesRef = useRef({});
  const { confirm: confirmReplacement, dialog: confirmationDialog } = useConfirmationDialog(`${accountId()}:${accountRoute}`);
  const [loadError, setLoadError] = useState('');
  const [loadGeneration, setLoadGeneration] = useState(0);
  const [recoveryDrafts, setRecoveryDrafts] = useState(null);
  const recoveryOfferVersions = useRef<DraftRecoveryVersions | undefined>(undefined);
  const [draftRevision, setDraftRevision] = useState(0);
  const [plansRevision, setPlansRevision] = useState(0);
  const [vocabularyCatalogRevision, setVocabularyCatalogRevision] = useState(0);
  const [moduleStatus, setModuleStatus] = useState({planning:'unloaded',productive:'unloaded', vocabulary:'unloaded', vocabularyCore:'unloaded', receptive:'unloaded'});
  const [bankStatus, setBankStatus] = useState({writing:'unloaded', speaking:'unloaded'});
  const [bankErrors, setBankErrors] = useState({writing:'', speaking:''});
  const moduleReads = useRef(new Map());
  const vocabularyTeachingReads = useRef(new Map());
  const vocabularyTeachingIds = useRef(new Set());
  const vocabularyAllPrepared = useRef(false);
  const hydratedCollections = useRef(new Set());
  const bankReads = useRef(new Map());
  const loadEpoch = useRef(0);
  const vocabularyCatalogReads = useRef(new Map());
  const committedVocabularyImports = useRef([]);
  const committedVocabularyFields = useRef([]);
  const committedVocabularyPreferences = useRef([]);
  const committedStudySettings = useRef([]);
  const committedPlanChanges = useRef([]);
  const committedExamExpansions = useRef([]);
  const nextEnqueueSeq = useRef(0);
  const pendingOps = useRef(new Set<number>());
  const beginSaveOp = () => {
    const seq = ++nextEnqueueSeq.current;
    pendingOps.current.add(seq);
    return seq;
  };
  const pruneCommittedRefs = () => {
    let minSeq = Infinity;
    for (const seq of pendingOps.current) {
      if (seq < minSeq) minSeq = seq;
    }
    const owner = accountId();
    const epoch = loadEpoch.current;
    const keep = (item: any) => item.owner === owner && (item.epoch === undefined || item.epoch === epoch) && (item.commitSeq ?? 0) >= minSeq;
    const bound = <T,>(items: T[]) => {
      const filtered = items.filter(keep);
      return filtered.length > 64 ? filtered.slice(-64) : filtered;
    };
    committedVocabularyImports.current = bound(committedVocabularyImports.current);
    committedVocabularyFields.current = bound(committedVocabularyFields.current);
    committedVocabularyPreferences.current = bound(committedVocabularyPreferences.current);
    committedStudySettings.current = bound(committedStudySettings.current);
    committedPlanChanges.current = bound(committedPlanChanges.current);
    committedExamExpansions.current = bound(committedExamExpansions.current);
  };
  const endSaveOp = (seq: number) => {
    pendingOps.current.delete(seq);
    pruneCommittedRefs();
  };
  const clearCommittedRefs = () => {
    committedVocabularyImports.current = [];
    committedVocabularyFields.current = [];
    committedVocabularyPreferences.current = [];
    committedStudySettings.current = [];
    committedPlanChanges.current = [];
    committedExamExpansions.current = [];
    pendingOps.current.clear();
  };
  const saveQueue = useRef(Promise.resolve());
  const pendingAutomaticSave = useRef(null);
  const acceptedPlanningRows = useRef(new Map());
  const planningStateRevision = useRef(0);
  const completingAttempt = useRef(false);
  const attemptSubmittedAt = useRef<{ id: string; at: string } | null>(null);
  const saveGeneration = useRef(0);
  const lastSaved = useRef(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; if (draftTimer.current) window.clearTimeout(draftTimer.current); if (toastTimer.current) window.clearTimeout(toastTimer.current); }; }, []);
  const stateRef = useRef(state);
  stateRef.current = state;

  const toast = useCallback((message: string, options?: ToastOptions) => {
    setToastMessage(message);
    setToastAction(options?.action ?? null);
    setToastVisible(true);
    setToastRevision((value) => value + 1);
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

  const persist = useCallback(
    (mutate?: (draft: any) => void, options?: { silent?: boolean; collections?: string[]; onError?: (message: string) => void }) => {
      const collections = options?.collections;
      const cloneKeys = collections
        ? [...new Set([
            ...collections.flatMap(key => key === 'profile' ? ['settings', 'activePlanId', 'reviewedAt'] : [key]),
            ...(collections.some(key => key === 'examAttempts' || key === 'intensiveSessions') ? ['plans'] : []),
          ])]
        : null;
      const next = cloneKeys ? cloneScope(stateRef.current, cloneKeys) : structuredClone(stateRef.current);
      if (mutate) mutate(next);
      if (!collections || collections.some(key => key === 'plans' || key === 'examAttempts' || key === 'intensiveSessions')) {
        completeReceptivePlanIfMatched(next, lastSaved.current);
      }
      stateRef.current = next;
      setState(next);
      return queueSave(next, options?.silent, false, options);
    },
    [toast],
  );

  function readySaveCollections() {
    const statuses = getCollectionStatuses();
    return statuses ? Object.keys(statuses).filter(key => statuses[key] === 'ready' && hydratedCollections.current.has(key)) : undefined;
  }

  function acknowledgeSaved(next, collections) {
    if (!collections) {
      if (!lastSaved.current) { lastSaved.current = structuredClone(next); return; }
      const previous = { ...lastSaved.current };
      for (const key of Object.keys(next)) {
        if (key !== 'lexicon' && previous[key] !== next[key]) {
          previous[key] = structuredClone(next[key]);
        }
      }
      lastSaved.current = previous;
      return;
    }
    const previous = { ...(lastSaved.current || loadState()) };
    collections.forEach(key => {
      if (key === 'profile') {
        ['settings', 'activePlanId', 'reviewedAt'].forEach(field => { previous[field] = structuredClone(next[field]); });
      } else if (key !== 'lexicon') previous[key] = structuredClone(next[key]);
    });
    lastSaved.current = previous;
  }

  function draftScopeValue(snapshot, id, promptKey) {
    return promptKey ? speakingResponseDraft(snapshot?.drafts?.[id], promptKey) : normalizeDraft(snapshot?.drafts?.[id]);
  }

  function changedDraftScopes(snapshot, baseline = lastSaved.current, owner = accountId(), includeTracked = true) {
    const ids = new Set([...Object.keys(baseline?.drafts || {}), ...Object.keys(snapshot?.drafts || {})]);
    return [...ids].flatMap(id => {
      const before = normalizeDraft(baseline?.drafts?.[id]);
      const current = normalizeDraft(snapshot?.drafts?.[id]);
      return [undefined, ...new Set([...Object.keys(before.responses || {}), ...Object.keys(current.responses || {})])].flatMap(promptKey => {
        const stamp = JSON.stringify(draftScopeValue(snapshot, id, promptKey));
        const key = JSON.stringify([owner, id, promptKey || '']);
        const tracked = draftStatusesRef.current[key];
        const changed = stamp !== JSON.stringify(draftScopeValue(baseline, id, promptKey));
        // A later edit can repeat the last acknowledged text and still await its own save.
        const outstanding = includeTracked && tracked?.stamp === stamp && tracked.status !== 'saved';
        return changed || outstanding ? [{ id, promptKey, key, stamp, generation: tracked?.generation || 0 }] : [];
      });
    });
  }

  function markDraftScopes(scopes, status, queued = false) {
    const updated = { ...draftStatusesRef.current };
    scopes.forEach(scope => {
      const current = JSON.stringify(draftScopeValue(stateRef.current, scope.id, scope.promptKey));
      if (current !== scope.stamp || (updated[scope.key]?.generation || 0) !== scope.generation) return;
      if (status === 'pending' && updated[scope.key]?.status === 'saving') return;
      updated[scope.key] = { status, stamp: scope.stamp, generation: scope.generation, queued: status === 'pending' && queued };
    });
    draftStatusesRef.current = updated;
    setDraftStatuses(updated);
  }

  function markDraftEdited(id, before, after) {
    const scopes = changedDraftScopes({ drafts: { [id]: after } }, { drafts: { [id]: before } }, accountId(), false);
    const updated = { ...draftStatusesRef.current };
    let statusChanged = false;
    scopes.forEach(scope => {
      const prev = updated[scope.key];
      if (!prev || prev.status !== 'unsaved') statusChanged = true;
      updated[scope.key] = { id: scope.id, promptKey: scope.promptKey, key: scope.key, status: 'unsaved', stamp: scope.stamp, generation: scope.generation + 1 };
    });
    draftStatusesRef.current = updated;
    if (statusChanged) setDraftStatuses(updated);
  }

  function saveFeedback(options?: { onError?: (message: string) => void }) {
    const owner = accountId(); const epoch = loadEpoch.current;
    if (!options?.onError) setSaveFailureMessage('');
    return (message: string) => {
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return;
      if (options?.onError) options.onError(message);
      else setSaveFailureMessage(message);
    };
  }

  function queueSave(next, silent = false, completion = false, options?: { collections?: string[]; onError?: (message: string) => void; onErrorDetail?: (detail: remoteModule.SaveErrorDetail) => void; submittedDraftId?: string }) {
    if (completingAttempt.current && !completion) return Promise.resolve(false);
    let generation = ++saveGeneration.current;
    const owner = accountId();
    const epoch = loadEpoch.current;
    let collections = readySaveCollections();
    if (options?.collections) collections = options.collections.filter(key => !collections || collections.includes(key));
    const mutatedCommitKeys = () => {
      const keys: string[] = [];
      if (acceptedPlanningRows.current.size > 0 || committedPlanChanges.current.length > 0) keys.push('plans', 'activePlanId', 'settings');
      for (const change of committedVocabularyFields.current) keys.push(change.key);
      for (const change of committedVocabularyImports.current) keys.push(change.key);
      if (committedStudySettings.current.length > 0 || committedVocabularyPreferences.current.length > 0) keys.push('settings', 'plans', 'activePlanId');
      if (committedExamExpansions.current.length > 0) keys.push('examAttempts', 'plans');
      return [...new Set(keys)];
    };
    const enqueueKeys = collections
      ? [...new Set([
          ...collections.flatMap(key => key === 'profile' ? ['settings', 'activePlanId', 'reviewedAt'] : [key]),
          ...(collections.some(key => key === 'examAttempts' || key === 'intensiveSessions') ? ['plans'] : []),
          ...mutatedCommitKeys(),
        ])]
      : null;
    let frozen = enqueueKeys ? cloneScope(next, enqueueKeys) : structuredClone(next);
    let clonedKeys = enqueueKeys ? new Set(enqueueKeys) : null;
    let planningRowsAtEnqueue = new Map(acceptedPlanningRows.current);
    let planningRevisionAtEnqueue = planningStateRevision.current;
    const draftsExcluded = Boolean(collections && !collections.includes('drafts'));
    let scopes = draftsExcluded ? [] : changedDraftScopes(frozen);
    if (!draftsExcluded && completion) {
      const combined = new Map([...scopes, ...changedDraftScopes(stateRef.current)].map(scope => [scope.key, scope]));
      scopes = [...combined.values()].map(scope => ({ ...scope, stamp: JSON.stringify(draftScopeValue(stateRef.current, scope.id, scope.promptKey)) }));
    }
    if (scopes.length && (!getCollectionStatuses() || getCollectionStatuses().drafts === 'ready')) {
      const drafts = completion ? stateRef.current.drafts : frozen.drafts;
      writeDraftRecovery(owner, Object.fromEntries([...new Set(scopes.map(scope => scope.id))]
        .filter(id => Object.hasOwn(drafts, id)).map(id => [id, drafts[id]])));
    }
    let opSeq = beginSaveOp();
    markDraftScopes(scopes, 'pending', true);
    let recoveryVersions = scopes.length || options?.submittedDraftId ? captureDraftRecovery(owner) : undefined;
    const submittedDraftId = options?.submittedDraftId;
    const submittedRecovery = submittedDraftId ? { [submittedDraftId]: stateRef.current.drafts[submittedDraftId] } : undefined;
    setSaveStatus('saving');
    if (!silent) pendingAutomaticSave.current = null;
    if (silent && pendingAutomaticSave.current?.epoch === epoch) {
      pendingOps.current.delete(pendingAutomaticSave.current.opSeq);
      pendingAutomaticSave.current.opSeq = opSeq;
      pendingAutomaticSave.current.snapshot = frozen;
      pendingAutomaticSave.current.clonedKeys = clonedKeys;
      pendingAutomaticSave.current.generation = generation;
      pendingAutomaticSave.current.collections = collections;
      pendingAutomaticSave.current.scopes = scopes;
      pendingAutomaticSave.current.recoveryVersions = recoveryVersions;
      pendingAutomaticSave.current.planningRowsAtEnqueue = planningRowsAtEnqueue;
      pendingAutomaticSave.current.planningRevisionAtEnqueue = planningRevisionAtEnqueue;
      return pendingAutomaticSave.current.operation;
    }
    const automatic = silent ? { opSeq, snapshot:frozen, clonedKeys, generation, collections, scopes, recoveryVersions, planningRowsAtEnqueue, planningRevisionAtEnqueue, epoch, operation:null } : null;
    if (automatic) pendingAutomaticSave.current = automatic;
    const operation = saveQueue.current.catch(() => {}).then(async () => {
      if (automatic) {
        opSeq = automatic.opSeq;
        frozen = automatic.snapshot; clonedKeys = automatic.clonedKeys; generation = automatic.generation;
        collections = automatic.collections;
        scopes = automatic.scopes;
        recoveryVersions = automatic.recoveryVersions;
        planningRowsAtEnqueue = automatic.planningRowsAtEnqueue;
        planningRevisionAtEnqueue = automatic.planningRevisionAtEnqueue;
        if (pendingAutomaticSave.current === automatic) pendingAutomaticSave.current = null;
      }
      try {
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      if (planningRevisionAtEnqueue !== planningStateRevision.current && (!collections || collections.some(key => key === 'profile' || key === 'plans'))) {
        saveFeedback(options)('Your schedule was refreshed while this save was waiting. Review the latest tasks and retry saving.');
        markDraftScopes(scopes, 'failed');
        if (generation === saveGeneration.current) { setSaveFailed(!options?.onError); setSaveStatus('failed'); }
        return false;
      }
      if (clonedKeys) {
        const missingMutated = [...new Set(mutatedCommitKeys())].filter(key => !clonedKeys!.has(key));
        if (missingMutated.length > 0) {
          frozen = cloneScope(frozen, missingMutated);
          missingMutated.forEach(key => clonedKeys!.add(key));
        }
      }
      // Rows accepted after this snapshot was frozen were never explicit deletions.
      // Reads share this queue, so acceptance cannot race an executing save.
      for (const [id, plan] of acceptedPlanningRows.current) {
        if (planningRowsAtEnqueue.get(id) !== plan && !frozen.plans.some(row => row.id === id)) frozen.plans.push(structuredClone(plan));
      }
      applyCommittedVocabulary(frozen, owner);
      if (!completion && !(collections && !collections.includes('drafts'))) {
        const outstanding = new Set(changedDraftScopes(frozen).map(scope => scope.key));
        scopes = scopes.filter(scope => outstanding.has(scope.key));
      }
      markDraftScopes(scopes, 'saving');
      let saved = false;
      let committedDraftIds: string[] = [];
      let capturedMessage = '';
      let capturedDetail: remoteModule.SaveErrorDetail | null = null;
      const finishSave = timeOperation('save');
      const emitFeedback = saveFeedback(options);
      const reportFeedback = (message: string) => {
        capturedMessage = message;
        emitFeedback(message);
      };
      try {
        saved = await saveState(frozen, reportFeedback, {
          collections,
          onDraftsCommitted: ids => { committedDraftIds = ids; },
          onErrorDetail: detail => {
            capturedDetail = detail;
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return;
            options?.onErrorDetail?.(detail);
          },
        });
      } catch (error) {
        saved = false;
        capturedDetail = classifyError(error);
        if (alive.current && accountId() === owner && epoch === loadEpoch.current) {
          if (capturedDetail.message) reportFeedback(capturedDetail.message);
          options?.onErrorDetail?.(capturedDetail);
        }
      }
      finally { finishSave(!saved); }
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      if (!saved && !capturedDetail) {
        capturedDetail = classifyError({ message: capturedMessage });
        options?.onErrorDetail?.(capturedDetail);
      }
      if (saved) {
        const plansChanged = (!collections || collections.includes('plans')) && JSON.stringify(frozen.plans) !== JSON.stringify(lastSaved.current?.plans);
        const planningSettingsChanged = (!collections || collections.includes('profile')) && planningSettingsKey(frozen.settings || {}) !== planningSettingsKey(lastSaved.current?.settings || {});
        if (plansChanged || planningSettingsChanged) setPlansRevision(value => value + 1);
        acknowledgeSaved(frozen, collections);
      }
      if (saved && recoveryVersions && (committedDraftIds.length || submittedRecovery)) {
        const committedDrafts = Object.fromEntries(committedDraftIds.map(id => [id, frozen.drafts[id]]));
        discardDraftRecovery(owner, submittedRecovery ? [committedDrafts, submittedRecovery] : [committedDrafts], recoveryVersions);
      }
      markDraftScopes(scopes, saved ? 'saved' : 'failed');
      if (alive.current && accountId() === owner && generation === saveGeneration.current) {
        setSaveFailed(!saved && !options?.onError);
        setSaveStatus(saved ? 'saved' : 'failed');
      }
      return saved;
      } finally {
        endSaveOp(opSeq);
      }
    });
    saveQueue.current = operation;
    if (automatic) automatic.operation = operation;
    return operation;
  }

  const refreshPlanningState=useCallback(()=>{
    const owner=accountId(),epoch=loadEpoch.current;
    pendingAutomaticSave.current=null;
    const operation=saveQueue.current.catch(()=>{}).then(async()=>{
      if(!alive.current||owner!==accountId()||epoch!==loadEpoch.current)throw new Error('Account load superseded');
      const latest=await readPlanningState();
      if(!alive.current||owner!==accountId()||epoch!==loadEpoch.current)throw new Error('Account load superseded');
      planningStateRevision.current+=1;acceptedPlanningRows.current.clear();
      committedStudySettings.current=committedStudySettings.current.filter(row=>row.owner!==owner);
      committedPlanChanges.current=committedPlanChanges.current.filter(row=>row.owner!==owner);
      committedVocabularyPreferences.current=committedVocabularyPreferences.current.filter(row=>row.owner!==owner);
      const next={...stateRef.current,...latest};stateRef.current=next;setState(next);
      acknowledgeSaved(next,['profile','plans']);
      setPlansRevision(value => value + 1);
      return latest;
    });
    saveQueue.current=operation.then(()=>true,()=>false);return operation;
  },[]);

  const persistNow = useCallback(
    (draft?: any, options?: { collections?: string[]; onError?: (message: string) => void; onErrorDetail?: (detail: remoteModule.SaveErrorDetail) => void }) => {
      const checkPlans = !options?.collections || options.collections.some(key => key === 'plans' || key === 'examAttempts' || key === 'intensiveSessions');
      const next = draft || stateRef.current;
      const prepared = checkPlans && next.plans === stateRef.current.plans ? cloneScope(next, ['plans']) : next;
      prepared.schemaVersion = STATE_VERSION;
      const guard = captureReceptiveCompletion(prepared);
      if (checkPlans) completeReceptivePlanIfMatched(prepared, lastSaved.current);
      const completedIds = guard.completedIds(prepared);
      stateRef.current = prepared;
      setState({ ...prepared });
      if (!completedIds.length) return queueSave(prepared, false, false, options);
      // A completed task is only real once its save finishes. A failure returns
      // the task to its saved state; a schedule conflict is refreshed and retried.
      const owner = accountId(), epoch = loadEpoch.current;
      const external = options?.onError;
      const externalDetail = options?.onErrorDetail;
      let feedback = '';
      let errorDetail: remoteModule.SaveErrorDetail | null = null;
      const withProfile = (snapshot: any, source: typeof guard) => options?.collections && source.activePlanChanged(snapshot) && !options.collections.includes('profile')
        ? [...options.collections, 'profile'] : options?.collections;
      const attempt = (snapshot: any, source: typeof guard) => queueSave(snapshot, false, false, {
        ...options,
        collections: withProfile(snapshot, source),
        onError: message => { feedback = message; },
        onErrorDetail: detail => { errorDetail = detail; },
      });
      const fail = (ids: string[], source: typeof guard) => {
        if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
        const restored = source.rollback(stateRef.current, ids);
        stateRef.current = restored; setState(restored);
        setPlansRevision(value => value + 1);
        const resolvedMessage = feedback || 'Could not save to your account. Try again.';
        saveFeedback(external ? { onError: external } : undefined)(resolvedMessage);
        externalDetail?.(errorDetail || classifyError({ message: resolvedMessage }));
        if (!external) setSaveFailed(true);
        setSaveStatus('failed');
        return false;
      };
      return attempt(prepared, guard).then(async saved => {
        if (saved) return true;
        if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
        const isConflict = errorDetail?.code === 'PLANNING_CONFLICT'
          || errorDetail?.code === 'SETTINGS_CONFLICT'
          || /changed on another device|baseline conflict|refresh.*preview/i.test(feedback);
        if (!isConflict) return fail(completedIds, guard);
        try {
          await refreshPlanningState();
          if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
          const retry = cloneScope(stateRef.current, ['plans', 'examAttempts', 'intensiveSessions']);
          const retryGuard = captureReceptiveCompletion(retry);
          completeReceptivePlanIfMatched(retry, lastSaved.current);
          const retryIds = retryGuard.completedIds(retry);
          stateRef.current = retry; setState({ ...retry });
          feedback = '';
          errorDetail = null;
          if (await attempt(retry, retryGuard)) return true;
          return fail(retryIds, retryGuard);
        } catch { return fail(completedIds, guard); }
      });
    },
    [toast, refreshPlanningState],
  );

  const mergeAccountData = useCallback((data, before) => {
    const next = { ...stateRef.current };
    const baseline = { ...(lastSaved.current || loadState()) };
    Object.entries(data).forEach(([key, rows]) => {
      if (key === 'drafts' && rows && typeof rows === 'object' && !Array.isArray(rows)) {
        const loaded = structuredClone(rows);
        const prior = before.drafts || {}, current = next.drafts || {};
        new Set([...Object.keys(prior), ...Object.keys(current)]).forEach(id => {
          if (JSON.stringify(prior[id]) === JSON.stringify(current[id])) return;
          if (!Object.hasOwn(current, id)) { delete loaded[id]; return; }
          const previous = normalizeDraft(prior[id]), live = normalizeDraft(current[id]), merged = normalizeDraft(loaded[id]);
          new Set([...Object.keys(previous), ...Object.keys(live)]).forEach(field => {
            if (field === 'responses' || field === 'sections' || JSON.stringify(previous[field]) === JSON.stringify(live[field])) return;
            if (Object.hasOwn(live, field)) merged[field] = structuredClone(live[field]); else delete merged[field];
          });
          if (previous.sections || live.sections) {
            const sections = { ...merged.sections };
            const empty = normalizeDraft({sections:{}}).sections;
            new Set([...Object.keys(previous.sections || {}), ...Object.keys(live.sections || {})]).forEach(section => {
              if ((previous.sections?.[section] ?? empty[section]) === (live.sections?.[section] ?? empty[section])) return;
              if (Object.hasOwn(live.sections || {}, section)) sections[section] = live.sections[section]; else delete sections[section];
            });
            merged.sections = sections;
          }
          if (previous.responses || live.responses) {
            const responses = { ...merged.responses };
            new Set([...Object.keys(previous.responses || {}), ...Object.keys(live.responses || {})]).forEach(prompt => {
              if (JSON.stringify(previous.responses?.[prompt]) === JSON.stringify(live.responses?.[prompt])) return;
              if (Object.hasOwn(live.responses || {}, prompt)) responses[prompt] = structuredClone(live.responses[prompt]); else delete responses[prompt];
            });
            merged.responses = responses;
          }
          loaded[id] = normalizeDraft(merged);
        });
        next.drafts = loaded;
        baseline.drafts = structuredClone(rows);
        hydratedCollections.current.add('drafts');
        return;
      }
      if (!Array.isArray(rows)) return;
      const prior = new Map((before[key] || []).map(row => [row.id, JSON.stringify(row)]));
      const current = new Map((next[key] || []).map(row => [row.id, row]));
      const loaded = new Map(rows.map(row => [row.id, row]));
      current.forEach((row, id) => { if (!prior.has(id) || prior.get(id) !== JSON.stringify(row)) loaded.set(id, row); });
      prior.forEach((_value, id) => { if (!current.has(id)) loaded.delete(id); });
      next[key] = [...loaded.values()];
      baseline[key] = structuredClone(rows);
      hydratedCollections.current.add(key);
    });
    lastSaved.current = baseline;
    stateRef.current = next; setState(next);
    return next;
  }, []);

  const ensureVocabularyTeaching = useCallback((entries, options = {}) => {
    const ids = [...new Set(options.entryIds || entries.map(entry => entry.id))]
      .filter(id => options.force || !vocabularyTeachingIds.current.has(id)).sort();
    const owner = accountId(), epoch = loadEpoch.current;
    if (!ids.length) {
      if (options.entryIds === undefined) vocabularyAllPrepared.current = true;
      return Promise.resolve();
    }
    const key = JSON.stringify([ids,Boolean(options.force)]);
    if (vocabularyTeachingReads.current.has(key)) return vocabularyTeachingReads.current.get(key);
    const request = import('./fieldbookVocabulary').then(({ VOCABULARY_CATALOG, loadReleasedVocabularyTeaching, genericWordbook }) =>
      loadReleasedVocabularyTeaching({entryIds:ids,allowMissingEntryIds:true,...(options.force?{force:true}:{})}).then(teaching => {
        if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
        for (const key of ['books','units','memberships']) {
          const identity = row => key === 'units' ? `${row.bookId}:${row.id}` : row.id;
          const rows = new Map(normalizeVocabularyIdentities(VOCABULARY_CATALOG[key]).map(row => [identity(row), row]));
          normalizeVocabularyIdentities(teaching[key]).forEach(row => rows.set(identity(row), key === 'books' ? genericWordbook(row) : row));
          VOCABULARY_CATALOG[key] = [...rows.values()];
        }
        ids.forEach(id => vocabularyTeachingIds.current.add(id));
        if (options.entryIds === undefined) vocabularyAllPrepared.current = true;
        setVocabularyCatalogRevision(revision => revision + 1);
      })
    ).finally(() => {
      if (vocabularyTeachingReads.current.get(key) === request) vocabularyTeachingReads.current.delete(key);
    });
    vocabularyTeachingReads.current.set(key, request);
    return request;
  }, []);

  const hasPreparedVocabularyScope = useCallback((entryIds?: string[]) => {
    if (entryIds !== undefined && entryIds.length === 0) return true;
    if (entryIds === undefined) return vocabularyAllPrepared.current;
    return entryIds.every(id => vocabularyTeachingIds.current.has(id));
  }, []);

  const ensureAccountModule = useCallback((module, options = {}) => {
    const owner = accountId();
    const epoch = loadEpoch.current;
    if (moduleReads.current.has(module)) {
      const loaded = moduleReads.current.get(module);
      if (!module.startsWith('vocabulary')) return loaded;
      // Account rows are merged once. A later page can widen teaching readiness
      // without replaying that older snapshot over a learner's current edits.
      return loaded.then(async () => {
        if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
        await ensureVocabularyTeaching(stateRef.current.vocabulary || [], options);
        if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
        return stateRef.current;
      });
    }
    const before = Object.fromEntries([...ACCOUNT_MODULES[module],'planningEvidence',...(module==='productive'?['drafts']:[])].map(key=>[key,structuredClone(stateRef.current[key]||(key==='drafts'?{}:[]))]));
    const finishTiming = timeOperation(module);
    setModuleStatus(status => ({...status, [module]:'loading'}));
    const request = readAccountModule(module).then(async ({data}) => {
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
      if (module.startsWith('vocabulary')) await ensureVocabularyTeaching(data.vocabulary || [], options);
      await yieldForLargeData(data);
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
      const next = mergeAccountData(data, before);
      if (module === 'productive') {
        await repairAssessments(next);
        const recovery = readDraftRecovery(owner);
        recoveryOfferVersions.current = recovery?.versions;
        const changed = recovery ? differentDrafts(recovery.drafts, next.drafts) : {};
        setRecoveryDrafts(Object.keys(changed).length ? changed : null);
      }
      if (module.startsWith('vocabulary')) {
        const { resolveRegionalSpellingWrongWords } = await import('./fieldbookVocabulary');
        const corrected = resolveRegionalSpellingWrongWords(next);
        if (corrected.length) void persistNow(next);
      }
      setModuleStatus(status => ({...status, [module]:'ready'}));
      finishTiming();
      return next;
    }).catch(error => {
      finishTiming(true);
      if (moduleReads.current.get(module) === request) moduleReads.current.delete(module);
      if (alive.current && owner === accountId() && epoch === loadEpoch.current) setModuleStatus(status => ({...status, [module]:'error'}));
      throw error;
    });
    moduleReads.current.set(module, request);
    return request;
  }, [mergeAccountData, persistNow, ensureVocabularyTeaching]);

  const acceptPlanningRows=useCallback(result=>{
    const current=stateRef.current;
    const known=new Set(current.plans.map(plan=>plan.id));
    for(const plan of result.plans)if(!known.has(plan.id))acceptedPlanningRows.current.set(plan.id,structuredClone(plan));
    const plans=[...new Map([...result.plans,...current.plans].map(row=>[row.id,row])).values()];
    rememberPlanningRows(result.rows);
    const next={...current,plans};stateRef.current=next;setState(next);
    if(lastSaved.current)lastSaved.current={...lastSaved.current,plans:[...new Map([...result.plans,...lastSaved.current.plans].map(row=>[row.id,row])).values()]};
    return {...result,plans:result.plans.map(row=>plans.find(plan=>plan.id===row.id))};
  },[]);
  const queuePlanningRead=useCallback(read=>{
    const owner=accountId(),epoch=loadEpoch.current;
    const operation=saveQueue.current.catch(()=>{}).then(async()=>{
      if(!alive.current||owner!==accountId()||epoch!==loadEpoch.current)throw new Error('Account load superseded');
      const result=await read();
      if(!alive.current||owner!==accountId()||epoch!==loadEpoch.current)throw new Error('Account load superseded');
      return acceptPlanningRows(result);
    });
    saveQueue.current=operation.then(()=>true,()=>false);
    return operation;
  },[acceptPlanningRows]);
  const loadPlanningHistoryPage=useCallback(options=>queuePlanningRead(()=>readPlanningHistoryPage(options)),[queuePlanningRead]);
  const ensurePlanningRows=useCallback(async ids=>{
    await queuePlanningRead(()=>loadPlanningRows(ids));return cloneScope(stateRef.current, ['plans', 'settings', 'activePlanId']);
  },[queuePlanningRead]);
  const ensureCompleteAccount=useCallback(async()=>{
    await Promise.all(['productive','vocabulary','receptive'].map(module=>ensureAccountModule(module)));
    await queuePlanningRead(async()=>{
      const complete=await readCompleteAccount();
      return {plans:complete?.plans||[],rows:complete?.planningRows||[]};
    });
    return cloneScope(stateRef.current, ['plans', 'settings', 'activePlanId']);
  },[ensureAccountModule,queuePlanningRead]);

  const ensureVocabularySession = useCallback(async (id) => {
    const owner = accountId(), epoch = loadEpoch.current;
    const current = stateRef.current.vocabularySessions?.find(row=>row.id===id);
    if (current) return current;
    const row = await loadVocabularySession(id);
    if (!alive.current || owner!==accountId() || epoch!==loadEpoch.current) throw new Error('Account load superseded');
    if (row) {
      const next={...stateRef.current,vocabularySessions:[...(stateRef.current.vocabularySessions||[]).filter(item=>item.id!==id),row]};
      stateRef.current=next;setState(next);
    }
    return row;
  }, []);

  const ensureQuestionBank = useCallback((skill, force = false) => {
    if (!force && bankReads.current.has(skill)) return bankReads.current.get(skill);
    const owner = accountId();
    const epoch = loadEpoch.current;
    setBankStatus(status => ({...status, [skill]:status[skill] === 'ready' ? 'ready' : 'loading'}));
    const request = readQuestionBank(skill, {force}).then(rows => {
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
      const key = skill === 'writing' ? 'questions' : 'speakingTopics';
      const retained = rows.map(row => {
        const previous = skill === 'speaking' && stateRef.current.speakingTopics.find(topic => topic.id === row.id);
        const samples = Object.fromEntries(['samples','sampleAnswer','sampleNotes','part3Samples'].filter(field => previous?.[field] !== undefined).map(field => [field, previous[field]]));
        return {...row, ...samples};
      });
      const next = {...stateRef.current, [key]: retained};
      stateRef.current = next; setState(next);
      if (skill === 'writing' && rows.length) setSelectedQuestionId(id => rows.some(row=>String(row.id)===String(id)) ? id : String(rows[0].id));
      if (skill === 'speaking' && rows.length) setSelectedTopicId(id => rows.some(row=>String(row.id)===String(id)) ? id : String(rows[0].id));
      setBankStatus(status => ({...status, [skill]:'ready'}));
      if (bankReads.current.get(skill) === request) bankReads.current.delete(skill);
      return rows;
    }).catch(error => {
      if (bankReads.current.get(skill) === request) {
        bankReads.current.delete(skill);
        if (alive.current && owner === accountId() && epoch === loadEpoch.current) setBankStatus(status => ({...status, [skill]:status[skill] === 'ready' ? 'ready' : 'error'}));
      }
      throw error;
    });
    bankReads.current.set(skill, request); return request;
  }, []);

  const ensureSpeakingSample = useCallback(async (topicId, options?: { force?: boolean }) => {
    const owner = accountId();
    const epoch = loadEpoch.current;
    const sample = await readSpeakingSample(topicId, options);
    if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
    if (sample) {
      const next = {...stateRef.current, speakingTopics:stateRef.current.speakingTopics.map(topic => String(topic.id) === String(topicId) ? {...topic,...sample,id:topic.id} : topic)};
      stateRef.current = next; setState(next);
    }
    return sample;
  }, []);

  useEffect(() => {
    if (!booted) return;
    const owner = accountId();
    const epoch = loadEpoch.current;
    const stops = ['writing','speaking'].map(skill => subscribeQuestionBank(skill, snapshot => {
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return;
      if (snapshot.rows !== undefined) {
        const key = skill === 'writing' ? 'questions' : 'speakingTopics';
        const rows = snapshot.rows.map(row => {
          if (skill !== 'speaking') return row;
          const previous = stateRef.current.speakingTopics.find(topic => topic.id === row.id);
          const samples = Object.fromEntries(['samples','sampleAnswer','sampleNotes','part3Samples'].filter(field => previous?.[field] !== undefined).map(field => [field, previous[field]]));
          return {...row, ...samples};
        });
        const next = {...stateRef.current, [key]: rows};
        stateRef.current = next; setState(next);
        setBankStatus(status => ({...status, [skill]: 'ready'}));
      }
      setBankErrors(errors => ({...errors, [skill]: snapshot.error ? 'Question bank could not be refreshed.' : ''}));
    }));
    return () => stops.forEach(stop => stop());
  }, [booted, loadGeneration]);

  function applyCommittedPlans(target, owner) {
    committedPlanChanges.current.filter(change => change.owner === owner && change.epoch===loadEpoch.current).forEach(change => {
      let applied=false;
      const before = new Map(change.before.map(plan=>[plan.id,JSON.stringify(plan)]));
      const after = new Map(change.after.map(plan=>[plan.id,plan]));
      target.plans = (target.plans || []).flatMap(plan => {
        if (!before.has(plan.id) || JSON.stringify(plan)!==before.get(plan.id)) return [plan];
        if(JSON.stringify(after.get(plan.id))!==before.get(plan.id))applied=true;
        return after.has(plan.id) ? [structuredClone(after.get(plan.id))] : [];
      });
      change.after.forEach(plan=>{ if (!before.has(plan.id) && !target.plans.some(row=>row.id===plan.id)) target.plans.push(structuredClone(plan)); });
      if (applied && target.activePlanId===change.beforeActivePlanId) target.activePlanId=change.afterActivePlanId;
      if (applied && target.settings.activeSkill===change.beforeActiveSkill) target.settings.activeSkill=change.afterActiveSkill;
    });
  }

  function applyCommittedVocabulary(target, owner) {
    applyCommittedPlans(target, owner);
    committedVocabularyFields.current.filter(change => change.owner === owner).forEach(change => applyVocabularyFields(target, change));
    committedStudySettings.current.filter(change => change.owner === owner).forEach(change => {
      let staleSettings = change.beforeVocabulary !== undefined && JSON.stringify(target.settings.vocabulary) === change.beforeVocabulary;
      Object.entries(change.after).forEach(([key, value]) => {
        if (JSON.stringify(target.settings[key]) === change.before[key]) { staleSettings = true; target.settings[key] = structuredClone(value); }
      });
      applyStudyPlans(target, change, staleSettings);
    });
    committedVocabularyPreferences.current.filter(change => change.owner === owner).forEach(change => {
      if (JSON.stringify(target.settings.vocabulary) === change.before) {
        target.settings.vocabulary = structuredClone(change.after);
      }
    });
    committedVocabularyImports.current.filter(change => change.owner === owner).forEach(change => {
      const rows = target[change.key] || (target[change.key] = []);
      const index = rows.findIndex(row => row.id === change.after.id);
      if (index < 0) rows.push(structuredClone(change.after));
      else if (JSON.stringify(rows[index]) === change.before) rows[index] = structuredClone(change.after);
    });
    committedExamExpansions.current.filter(change => change.owner === owner && change.epoch === loadEpoch.current).forEach(change => applyExamExpansion(target, change));
  }

  function examQuestionIds(attempt) {
    return (attempt?.questionSnapshot?.map(question=>question.id) || Object.keys(attempt?.questionTypes || {})).slice().sort();
  }

  function applyExamExpansion(target, change) {
    const rows = target.examAttempts || (target.examAttempts = []);
    let attempt = rows.find(row=>row.id===change.after.id);
    if (!attempt) { attempt=structuredClone(change.after); rows.push(attempt); }
    if (attempt.planId!==change.after.planId || attempt.sourceId!==change.after.sourceId || attempt.skill!==change.after.skill) return;
    if (!['active','paused'].includes(attempt.status)) return;
    const scope=JSON.stringify(examQuestionIds(attempt));
    if (scope!==change.beforeScope && scope!==change.afterScope) return;
    // Rebase only expansion fields over older queued snapshots. A later answer,
    // annotation, task edit, or terminal session state keeps its own value.
    for (const field of ['responses','evidence','keywords','errorReasons']) {
      const prior=change.before?.[field] || {}, values=change.after[field] || {};
      const live=attempt[field] || (attempt[field]={});
      for (const id of new Set([...Object.keys(prior),...Object.keys(values)])) {
        if (JSON.stringify(live[id])!==JSON.stringify(prior[id])) continue;
        if (Object.hasOwn(values,id)) live[id]=structuredClone(values[id]); else delete live[id];
      }
    }
    attempt.questionSnapshot=structuredClone(change.after.questionSnapshot);
    attempt.questionTypes=structuredClone(change.after.questionTypes);
    attempt.elapsedSeconds=Math.max(Number(attempt.elapsedSeconds)||0,Number(change.after.elapsedSeconds)||0);
    for (const field of ['status','hintsEnabled','answerRevealed','checkedQuestionIds','audioPosition','updatedAt']) {
      if (JSON.stringify(attempt[field])===JSON.stringify(change.before?.[field])) attempt[field]=structuredClone(change.after[field]);
    }
    const plan=target.plans?.find(row=>row.id===change.planId);
    if (plan?.target?.type!=='section' || plan.target.sectionId!==change.sectionId || ['completed','skipped'].includes(plan.status)) return;
    const plannedScope=JSON.stringify([...(plan.target.questionIds || [])].sort());
    if (plannedScope!==change.beforePlanScope && plannedScope!==change.afterScope) return;
    plan.target={...plan.target,questionIds:change.after.questionSnapshot.map(question=>question.id),questionScope:'full-section'};
    plan.quantity=change.quantity;
  }

  // Scope expansion must never expose new questions before the durable write.
  // Other exam saves retain their existing optimistic behavior.
  const commitExamSectionExpansion = useCallback((expanded: ExamAttempt, options?: {onError?: (message: string)=>void; expectedQuestionIds?: string[]}) => {
    const owner=accountId(),epoch=loadEpoch.current,generation=++saveGeneration.current;
    const frozen=structuredClone(expanded);
    const expected=options?.expectedQuestionIds?.slice().sort();
    const fail=(message: string)=>{if(alive.current && owner===accountId() && epoch===loadEpoch.current){saveFeedback(options)(message);if(generation===saveGeneration.current){setSaveStatus('failed');setSaveFailed(!options?.onError);}}return false;};
    const opSeq=beginSaveOp();
    setSaveStatus('saving');pendingAutomaticSave.current=null;
    const operation=saveQueue.current.catch(()=>{}).then(async()=>{
      try {
      if(!alive.current||owner!==accountId()||epoch!==loadEpoch.current||completingAttempt.current)return false;
      const statuses=getCollectionStatuses();
      if(statuses && (statuses.examAttempts!=='ready'||statuses.plans!=='ready'))return fail('Your session is still loading. Retry adding the missing questions.');
      const current=cloneScope(stateRef.current,['examAttempts','plans','settings','activePlanId']);applyCommittedVocabulary(current,owner);
      const prior=current.examAttempts.find(row=>row.id===frozen.id);
      const plan=current.plans.find(row=>row.id===frozen.planId);
      const questions=frozen.questionSnapshot || [],ids=examQuestionIds(frozen);
      const original=expected || examQuestionIds(prior);
      if(frozen.mode!=='practice'||!['active','paused'].includes(frozen.status)||!questions.length||new Set(ids).size!==ids.length||questions.some(question=>question.skill!==frozen.skill||!frozen.sectionIds.includes(question.sectionId)))return fail('This session cannot add those questions. Reload it and retry.');
      if(prior && (!['active','paused'].includes(prior.status)||prior.skill!==frozen.skill||prior.mode!==frozen.mode||prior.planId!==frozen.planId||prior.sourceId!==frozen.sourceId||JSON.stringify(examQuestionIds(prior))!==JSON.stringify(original)))return fail('This session changed while loading. Retry from its current questions.');
      if(plan?.target?.type!=='section'||plan.target.skill!==frozen.skill||!['pending','in_progress'].includes(plan.status)||!frozen.sectionIds.includes(plan.target.sectionId)||original.some(id=>!ids.includes(id))||JSON.stringify([...(plan.target.questionIds||[])].sort())!==JSON.stringify(original))return fail('This task changed while loading. Retry from its current questions.');
      const after={...frozen};
      if(prior){
        const newer=Date.parse(prior.updatedAt)>Date.parse(frozen.updatedAt);
        for(const field of ['responses','evidence','keywords','errorReasons']) after[field]=newer?{...frozen[field],...prior[field]}:{...prior[field],...frozen[field]};
        after.elapsedSeconds=Math.max(Number(prior.elapsedSeconds)||0,Number(frozen.elapsedSeconds)||0);
        if(newer)for(const field of ['status','hintsEnabled','answerRevealed','checkedQuestionIds','audioPosition','updatedAt'])after[field]=structuredClone(prior[field]);
      }
      const change={owner,epoch,before:structuredClone(prior),after,beforeScope:JSON.stringify(original),afterScope:JSON.stringify(ids),planId:plan.id,sectionId:plan.target.sectionId,beforePlanScope:JSON.stringify(original),quantity:questions.reduce((total,question)=>total+questionSlotCount(question),0),commitSeq:nextEnqueueSeq.current};
      applyExamExpansion(current,change);
      let saved=false;
      try{saved=await saveState(current,saveFeedback(options),{collections:['examAttempts','plans']});}catch{saved=false;}
      if(!alive.current||owner!==accountId()||epoch!==loadEpoch.current)return false;
      if(generation===saveGeneration.current){setSaveStatus(saved?'saved':'failed');setSaveFailed(!saved&&!options?.onError);}
      if(saved){
        change.commitSeq=nextEnqueueSeq.current;
        committedExamExpansions.current.push(change);acknowledgeSaved(current,['examAttempts','plans']);
        const latest=cloneScope(stateRef.current,['examAttempts','plans']);applyCommittedVocabulary(latest,owner);stateRef.current=latest;setState(latest);
        setPlansRevision(value => value + 1);
      }
      return saved;
      } finally {
        endSaveOp(opSeq);
      }
    });
    saveQueue.current=operation;return operation;
  },[toast]);

  function applyVocabularyFields(target, change) {
    const rows = target[change.key] || (target[change.key] = []);
    let row = rows.find(item => item.id === change.id || change.key === 'wordbookProgress' && item.bookId === change.seed.bookId && item.unitId === change.seed.unitId);
    if (!row) { row = structuredClone(change.seed); rows.push(row); }
    Object.entries(change.after).forEach(([field, value]) => {
      if (change.key === 'vocabulary' && ['senses','sources'].includes(field)) {
        const identity = item => field === 'senses' ? item.id : vocabularySourceKey(item);
        const before = JSON.parse(change.before[field] || '[]');
        const prior = new Map(before.map(item=>[identity(item),JSON.stringify(item)]));
        const current = row[field] || (row[field] = []);
        value.forEach(item => {
          const id = identity(item); const index = current.findIndex(existing=>identity(existing)===id);
          if (index < 0) current.push(structuredClone(item));
          else if (JSON.stringify(current[index]) === prior.get(id)) current[index] = structuredClone(item);
        });
        // A collected definition may become the primary meaning of a pending word.
        // Preserve a later user reorder, while applying the committed order otherwise.
        if (field === 'senses') {
          const previousOrder = before.map(identity);
          const liveOrder = current.filter(item => prior.has(identity(item))).map(identity);
          if (JSON.stringify(liveOrder) === JSON.stringify(previousOrder)) {
            const order = new Map(value.map((item, index) => [identity(item), index]));
            current.sort((a, b) => (order.get(identity(a)) ?? value.length) - (order.get(identity(b)) ?? value.length));
          }
        }
        return;
      }
      if (JSON.stringify(row[field]) === change.before[field]) row[field] = structuredClone(value);
    });
  }

  // Save targeted vocabulary fields without optimistic mutation. Queue execution
  // starts from the latest state; successful fields also survive older autosaves.
  const commitVocabularyFields = useCallback((prepare, options?: { onError?: (message: string) => void }) => {
    const owner = accountId();
    const epoch = loadEpoch.current;
    const generation = ++saveGeneration.current;
    const opSeq = beginSaveOp();
    setSaveStatus('saving');
    pendingAutomaticSave.current = null;
    const operation = saveQueue.current.catch(() => {}).then(async () => {
      try {
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current || completingAttempt.current) return false;
      try { await ensureAccountModule('vocabulary'); } catch {
        if (alive.current && accountId() === owner && epoch === loadEpoch.current && generation === saveGeneration.current) {
          setSaveStatus('failed'); setSaveFailed(!options?.onError);
          saveFeedback(options)('Your vocabulary could not load. Retry saving.');
        }
        return false;
      }
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current || completingAttempt.current) return false;
      const vocabKeys = ['vocabulary', 'vocabularyStates', 'wordbookProgress'];
      const extraKeys = [
        ...committedVocabularyFields.current.map(c => c.key),
        ...committedVocabularyImports.current.map(c => c.key),
        ...(committedPlanChanges.current.length > 0 ? ['plans', 'activePlanId', 'settings'] : []),
        ...(committedStudySettings.current.length > 0 || committedVocabularyPreferences.current.length > 0 ? ['settings', 'plans', 'activePlanId'] : []),
        ...(committedExamExpansions.current.length > 0 ? ['examAttempts', 'plans'] : []),
      ];
      const before = cloneScope(stateRef.current, [...new Set([...vocabKeys, ...extraKeys])]);
      applyCommittedVocabulary(before, owner);
      const next = cloneScope(before, vocabKeys);
      const targets = prepare(next);
      if (!targets) { setSaveStatus('failed'); setSaveFailed(!options?.onError); saveFeedback(options)('This vocabulary entry is unavailable. Reload it and retry.'); return false; }
      const changes = targets.flatMap(({key,id,fields}) => {
        const prior = before[key]?.find(row => row.id === id);
        const after = next[key]?.find(row => row.id === id);
        if (!after) return [];
        return [{owner,key,id,seed:structuredClone(after),before:Object.fromEntries(fields.map(field=>[field,JSON.stringify(prior?.[field])])),after:Object.fromEntries(fields.map(field=>[field,structuredClone(after[field])]))}];
      });
      let saved = false;
      const targetCollections = [...new Set(targets.map(target => target.key))];
      const ready = readySaveCollections();
      const collections = targetCollections.filter(key => !ready || ready.includes(key));
      try { saved = await saveState(next, saveFeedback(options), {collections}); } catch { saved = false; }
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      if (generation === saveGeneration.current) { setSaveFailed(!saved && !options?.onError); setSaveStatus(saved ? 'saved' : 'failed'); }
      if (saved) {
        acknowledgeSaved(next, collections);
        const commitSeq = nextEnqueueSeq.current;
        committedVocabularyFields.current.push(...changes.map(c => ({ ...c, commitSeq })));
        const appliedKeys = [...new Set(changes.map(c => c.key))];
        const current = cloneScope(stateRef.current, appliedKeys);
        applyCommittedVocabulary(current, owner);
        stateRef.current = current; setState(current);
      }
      return saved;
      } finally {
        endSaveOp(opSeq);
      }
    });
    saveQueue.current = operation;
    return operation;
  }, [toast, ensureAccountModule]);

  const saveVocabularyLearning = useCallback((bookId, unitId, learning, options?) => {
    const frozen = structuredClone(learning);
    return commitVocabularyFields(next => {
      let row = next.wordbookProgress.find(item => item.bookId === bookId && item.unitId === unitId);
      if (!row) { row = {id:`learning:${JSON.stringify([bookId,unitId])}`,bookId,unitId,completedEntryIds:[],status:'in_progress',updatedAt:frozen.updatedAt}; next.wordbookProgress.push(row); }
      row.learning = frozen; row.updatedAt = frozen.updatedAt;
      return [{key:'wordbookProgress',id:row.id,fields:['learning','updatedAt']}];
    }, options);
  }, [commitVocabularyFields]);

  const saveVocabularyStatus = useCallback(async (entryId, senseId, status, sourceEntry, options?) => {
    const { addVocabularyItem: addItem, normalizeAnswer: normAnswer, setVocabularyManualStatus: setManual } = await import('./fieldbookVocabulary');
    return commitVocabularyFields(next => {
      const stored = sourceEntry ? addItem(next, sourceEntry).item : next.vocabulary.find(row=>row.id===entryId);
      const requestedSense = sourceEntry?.senses.find(sense=>sense.id===senseId);
      const canonicalSense = stored?.senses.find(sense=>sense.id===senseId) || (requestedSense && stored?.senses.find(sense=>normAnswer(sense.definition)===normAnswer(requestedSense.definition) && normAnswer(sense.pos)===normAnswer(requestedSense.pos)));
      if (!stored || !canonicalSense) return null;
      const learning = setManual(next, stored.id, status, canonicalSense.id);
      if (!learning) return null;
      const targets = [{key:'vocabularyStates',id:learning.id,fields:['manualStatus','statusSource','updatedAt']}];
      if (sourceEntry) targets.push({key:'vocabulary',id:stored.id,fields:['senses','sources','updatedAt']});
      return targets;
    }, options);
  }, [commitVocabularyFields]);

  const saveVocabularyEntry = useCallback(async (input, options?) => {
    const frozen = structuredClone(input);
    const { addVocabularyItem: addItem } = await import('./fieldbookVocabulary');
    return commitVocabularyFields(next => {
      const result = addItem(next, frozen);
      if (!result.item) return null;
      return [{key:'vocabulary',id:result.item.id,fields:['senses','sources','updatedAt']}, ...next.vocabularyStates.filter(row=>row.entryId===result.item.id).map(row=>({key:'vocabularyStates',id:row.id,fields:[]}))];
    }, options);
  }, [commitVocabularyFields]);

  const collectVocabularyEntry = useCallback(async (input, options?) => {
    const frozen = structuredClone(input);
    const { collectVocabularyChoice: collectChoice } = await import('./fieldbookVocabulary');
    return commitVocabularyFields(next => {
      const existingStates = new Set(next.vocabularyStates.map(row => row.id));
      const result = collectChoice(next, frozen);
      if (!result.item) return null;
      return [{key:'vocabulary',id:result.item.id,fields:['senses','sources','tags','meaning','example','enrichmentPending','updatedAt']},
        ...next.vocabularyStates.filter(row=>row.entryId===result.item.id && !existingStates.has(row.id)).map(row=>({key:'vocabularyStates',id:row.id,fields:[]}))];
    }, options);
  }, [commitVocabularyFields]);

  const saveVocabularyStatuses = useCallback(async (ids, status, options?) => {
    const selected = [...ids];
    const { setVocabularyManualStatus: setManual } = await import('./fieldbookVocabulary');
    return commitVocabularyFields(next => selected.flatMap(id => {
      const entry = next.vocabulary.find(item => item.id === id);
      return (entry?.senses || []).flatMap(sense => {
        const learning = setManual(next, id, status, sense.id);
        return learning ? [{key:'vocabularyStates',id:learning.id,fields:['manualStatus','statusSource','updatedAt']}] : [];
      });
    }), options);
  }, [commitVocabularyFields]);

  function applyStudyPlans(target, change, staleSettings) {
    let stalePlans = false;
    change.removedPlans.forEach(before => {
      const index = target.plans.findIndex(plan => plan.id === before.id && JSON.stringify(plan) === JSON.stringify(before));
      if (index < 0) return;
      stalePlans = true;
      if (target.activePlanId === before.id && change.beforeActivePlanId === before.id) target.activePlanId = change.afterActivePlanId;
      const replacement = change.addedPlans.find(plan => plan.id === before.id);
      if (replacement) target.plans[index] = structuredClone(replacement);
      else target.plans.splice(index, 1);
    });
    if (staleSettings || stalePlans) change.addedPlans.forEach(plan => { if (!target.plans.some(row => row.id === plan.id)) target.plans.push(structuredClone(plan)); });
    if (staleSettings || stalePlans) target.plans.sort(compareStudyPlans);
    if (change.removedPlanIds.includes(target.activePlanId) && !target.plans.some(plan => plan.id === target.activePlanId)) target.activePlanId = null;
  }

  const persistVocabularyImport = useCallback((draft, batchId, options?) => {
    const owner = accountId();
    const epoch = loadEpoch.current;
    const before = cloneScope(stateRef.current, vocabularyLists);
    const frozen = cloneScope(draft, vocabularyLists);
    const opSeq = beginSaveOp();
    setSaveStatus('saving');
    pendingAutomaticSave.current = null;
    const operation = saveQueue.current.catch(() => {}).then(async () => {
      try {
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      applyCommittedVocabulary(frozen, owner);
      const saved = await saveVocabularyImport(frozen, batchId, saveFeedback(options));
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      if (alive.current && accountId() === owner) {
        setSaveFailed(!saved && !options?.onError); setSaveStatus(saved ? 'saved' : 'failed');
        if (saved) {
          const commitSeq = nextEnqueueSeq.current;
          vocabularyLists.forEach(key => {
            const prior = new Map((before[key] || []).map(row => [row.id, JSON.stringify(row)]));
            frozen[key].forEach(row => {
              if (prior.get(row.id) !== JSON.stringify(row)) committedVocabularyImports.current.push({ owner, key, before: prior.get(row.id), after: structuredClone(row), commitSeq });
            });
          });
          const next = cloneScope(stateRef.current, vocabularyLists);
          applyCommittedVocabulary(next, owner);
          stateRef.current = next; setState(next);
        }
      }
      return saved;
      } finally {
        endSaveOp(opSeq);
      }
    });
    saveQueue.current = operation;
    return operation;
  }, [toast]);

  const persistVocabularySession = useCallback((draft, sessionId, options?) => {
    const owner=accountId();
    const keys=[...vocabularyLists,'vocabularySessions'];
    const before=cloneScope(stateRef.current, keys);const frozen=cloneScope(draft, keys);
    const epoch = loadEpoch.current;
    const generation=++saveGeneration.current;
    const opSeq=beginSaveOp();
    setSaveStatus('saving');
    pendingAutomaticSave.current = null;
    const operation=saveQueue.current.catch(()=>{}).then(async()=>{
      try {
      if(!alive.current || accountId()!==owner || epoch !== loadEpoch.current)return false;
      applyCommittedVocabulary(frozen,owner);
      let saved=false;try{saved=await saveVocabularySession(frozen,sessionId,saveFeedback(options));}catch{saved=false;}
      if(!alive.current || accountId()!==owner || epoch !== loadEpoch.current)return false;
      if(alive.current&&accountId()===owner){
        if(generation===saveGeneration.current){setSaveFailed(!saved && !options?.onError);setSaveStatus(saved?'saved':'failed');}
        if(saved){
          const commitSeq=nextEnqueueSeq.current;
          keys.forEach(key=>{const previous=new Map((before[key]||[]).map(row=>[row.id,JSON.stringify(row)]));(frozen[key]||[]).forEach(row=>{if(previous.get(row.id)!==JSON.stringify(row))committedVocabularyImports.current.push({owner,key,before:previous.get(row.id),after:structuredClone(row),commitSeq});});});
          const next=cloneScope(stateRef.current, keys);applyCommittedVocabulary(next,owner);stateRef.current=next;setState(next);
        }
      }
      return saved;
      } finally {
        endSaveOp(opSeq);
      }
    });
    saveQueue.current=operation;
    // Queue the plan write only after this operation settles. Awaiting a write
    // inside its own saveQueue would deadlock. A session RPC replay is safe if
    // the practice saved but the following plan write needs another attempt.
    return operation.then(async saved=>{
      if(!saved || !alive.current || accountId()!==owner || epoch!==loadEpoch.current)return false;
      const { vocabularyTaskSubmissionOutcome } = await import('./fieldbookVocabulary');
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      const session=frozen.vocabularySessions?.find(row=>row.id===sessionId);
      const outcome=vocabularyTaskSubmissionOutcome(stateRef.current,session);
      if(session?.planId){
        if(outcome.taskStatus!=='completed'){options?.onResult?.(outcome);return true;}
          let completed=false,planFeedback='';
          try { completed=await mutatePlans(draft=>completeVocabularyPlan(draft,session),{onError:message=>{planFeedback=message;}}); } catch { /* Keep the prepared session available for retry. */ }
        if(!alive.current || accountId()!==owner || epoch!==loadEpoch.current)return false;
          if(!completed && (planningErrorCodeRef.current === 'PLANNING_CONFLICT' || /changed on another device|baseline conflict|refresh.*preview/i.test(planFeedback))){
            try{
              await refreshPlanningState();
              if(!alive.current || accountId()!==owner || epoch!==loadEpoch.current)return false;
              const latestOutcome=vocabularyTaskSubmissionOutcome(stateRef.current,session);
              if(['already-completed','changed','requirements-unmet'].includes(latestOutcome.taskStatus)){
                options?.onResult?.(latestOutcome);setSaveFailed(false);setSaveStatus('saved');return true;
              }
              // Another part of the schedule changed. This task is still open, so finish it on the latest schedule.
              if(latestOutcome.taskStatus==='completed'){
                planFeedback='';
                try { completed=await mutatePlans(draft=>completeVocabularyPlan(draft,session),{onError:message=>{planFeedback=message;}}); } catch { /* Fall through to the explicit retry state. */ }
                if(!alive.current || accountId()!==owner || epoch!==loadEpoch.current)return false;
                const settled=stateRef.current.plans.find(row=>row.id===session.planId);
                if(!completed&&settled?.status==='completed'&&settled.linkedSessionId===session.id)completed=true;
              }
            }catch{/* Keep the same session for an explicit retry when refresh is unavailable. */}
          }
        if(!completed){
          options?.onResult?.({...outcome,taskStatus:'retry',message:'Learning saved. The task update failed; retry this same submission to update the task.'});
          saveFeedback(options)('Your review is saved, but the task status could not be saved. Retry submission to finish updating the task.');
          setSaveFailed(!options?.onError);setSaveStatus('failed');
          return false;
        }
      }
      options?.onResult?.(outcome);
      if(readVocabularyDraft(owner)?.id===sessionId)clearVocabularyDraft(owner);
      return true;
    });
  },[toast,refreshPlanningState]);

  const saveVocabularyPreferences = useCallback(async(input)=>{
    studySettingsErrorRef.current = '';
    studySettingsErrorCodeRef.current = null;
    setStudySettingsError('');
    const owner=accountId();const changes=structuredClone(input);
    const epoch = loadEpoch.current;
    const generation=++saveGeneration.current;
    const opSeq=beginSaveOp();
    setSaveStatus('saving');
    pendingAutomaticSave.current = null;
    const operation=saveQueue.current.catch(()=>{}).then(async()=>{
      try {
      if(!alive.current || accountId()!==owner || epoch !== loadEpoch.current)return false;
      const current=cloneScope(stateRef.current,['settings']);applyCommittedVocabulary(current,owner);
      const preferences=normalizeVocabularyPreferences({...current.settings.vocabulary,...changes});current.settings.vocabulary=preferences;
      const previousPreferences=JSON.stringify(stateRef.current.settings.vocabulary);
      const collections = ['profile'];
      let saved=false;
      let capturedDetail: remoteModule.SaveErrorDetail | null = null;
      let capturedMessage = '';
      try{saved=await saveState(current,message=>{if(!alive.current || accountId()!==owner || epoch!==loadEpoch.current)return;capturedMessage=message;studySettingsErrorRef.current=`${message} Your changes are still here.`;setStudySettingsError(studySettingsErrorRef.current);},{collections,onErrorDetail:detail=>{capturedDetail=detail;}});}catch(error){saved=false;capturedDetail=classifyError(error);}
      if(!alive.current || accountId()!==owner || epoch !== loadEpoch.current)return false;
      if(!saved){
        const resolved = capturedDetail || classifyError({ message: capturedMessage });
        studySettingsErrorCodeRef.current = resolved.code === 'PLANNING_CONFLICT' ? 'SETTINGS_CONFLICT' : resolved.code;
      } else {
        studySettingsErrorCodeRef.current = null;
      }
      if(alive.current&&accountId()===owner){if(generation===saveGeneration.current){setSaveFailed(false);setSaveStatus(saved?'saved':'failed');}if(saved){committedVocabularyPreferences.current.push({owner,before:previousPreferences,after:structuredClone(preferences),commitSeq:nextEnqueueSeq.current});const next=cloneScope(stateRef.current,['settings']);next.settings.vocabulary=preferences;stateRef.current=next;setState(next);}}
      return saved;
      } finally {
        endSaveOp(opSeq);
      }
    });saveQueue.current=operation;return operation;
  },[toast]);

  const saveStudySettings = useCallback(async (input) => {
    studySettingsErrorRef.current = '';
    studySettingsErrorCodeRef.current = null;
    setStudySettingsError('');
    if (completingAttempt.current) return false;
    const owner = accountId();
    const epoch = loadEpoch.current;
    try {
      await Promise.all([
        ensureAccountModule('planning'),
        ensureAccountModule('vocabularyCore', { entryIds: [] }),
      ]);
      if (stateRef.current.wordbookEnrollments?.length) await loadVocabularyCatalog();
    } catch (error) {
      if(alive.current && owner===accountId() && epoch===loadEpoch.current){
        const detail = classifyError(error);
        studySettingsErrorCodeRef.current = detail.code === 'PLANNING_CONFLICT' ? 'SETTINGS_CONFLICT' : detail.code;
        studySettingsErrorRef.current = 'Could not load your study data. Your changes are still here. Check your connection and retry.';
        setStudySettingsError(studySettingsErrorRef.current);
      }
      return false;
    }
    if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
    const changes = structuredClone(input);
    const generation = ++saveGeneration.current;
    const opSeq = beginSaveOp();
    setSaveStatus('saving');
    pendingAutomaticSave.current = null;
    const operation = saveQueue.current.catch(() => {}).then(async () => {
      try {
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      const current = cloneScope(stateRef.current, ['settings', 'plans', 'activePlanId']);
      applyCommittedVocabulary(current, owner);
      const beforeVocabulary = JSON.stringify(current.settings.vocabulary);
      const studyChanges = Object.fromEntries(Object.entries(changes).filter(([key]) => key !== 'vocabulary'));
      const change: any = {
        owner,
        before: Object.fromEntries(Object.keys(studyChanges).map(key => [key, JSON.stringify(current.settings[key])])),
        after: studyChanges,
        beforeVocabulary: Object.prototype.hasOwnProperty.call(changes, 'vocabulary') ? beforeVocabulary : undefined,
        removedPlanIds: [],
        removedPlans: [],
        addedPlans: [],
        beforeActivePlanId: current.activePlanId,
        afterActivePlanId: current.activePlanId,
      };
      const previousPlanningKey = planningSettingsKey(current.settings);
      Object.assign(current.settings, studyChanges);
      if (Object.prototype.hasOwnProperty.call(changes, 'vocabulary')) current.settings.vocabulary = normalizeVocabularyPreferences({ ...current.settings.vocabulary, ...changes.vocabulary });
      if (planningSettingsKey(current.settings) !== previousPlanningKey) {
        const previousPlans = structuredClone(current.plans);
        const { ensureUnifiedPlansAsync } = await import('../lib/planTemplates');
        if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
        await ensureUnifiedPlansAsync(current);
        if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
        try { await bindCurrentPlanTargets(current); }
        catch (error) {
          if(alive.current && owner===accountId() && epoch===loadEpoch.current && generation===saveGeneration.current){
            const detail = classifyError(error);
            studySettingsErrorCodeRef.current = detail.code === 'PLANNING_CONFLICT' ? 'SETTINGS_CONFLICT' : detail.code;
            setSaveFailed(false);setSaveStatus('failed');
            studySettingsErrorRef.current=`${error instanceof Error ? error.message : 'Could not load the planned exercises.'} Your changes are still here. Retry saving.`;
            setStudySettingsError(studySettingsErrorRef.current);
          }
          return false;
        }
        // Replay only the canonical planner/binder changes, preserving concurrent plan edits.
        const previousById = new Map(previousPlans.map(plan => [plan.id, JSON.stringify(plan)]));
        const currentById = new Map(current.plans.map(plan => [plan.id, JSON.stringify(plan)]));
        change.removedPlans = previousPlans.filter(plan => currentById.get(plan.id) !== JSON.stringify(plan));
        change.removedPlanIds = change.removedPlans.map(plan => plan.id);
        change.addedPlans = current.plans.filter(plan => previousById.get(plan.id) !== JSON.stringify(plan));
        change.afterActivePlanId = current.activePlanId;
      }
      let saved = false;
      let capturedDetail: remoteModule.SaveErrorDetail | null = null;
      let capturedMessage = '';
      const collections = ['profile', 'plans'];
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      try {
        saved = await saveState(
          current,
          message => {
            if(!alive.current || accountId()!==owner || epoch!==loadEpoch.current)return;
            capturedMessage = message;
            studySettingsErrorRef.current=`${message} Your changes are still here.`;
            setStudySettingsError(studySettingsErrorRef.current);
          },
          {
            collections,
            onErrorDetail: detail => { capturedDetail = detail; },
          },
        );
      } catch (error) {
        saved = false;
        capturedDetail = classifyError(error);
      }
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      if (!saved) {
        const resolved = capturedDetail || classifyError({ message: capturedMessage });
        studySettingsErrorCodeRef.current = resolved.code === 'PLANNING_CONFLICT' ? 'SETTINGS_CONFLICT' : resolved.code;
      } else {
        studySettingsErrorCodeRef.current = null;
      }
      if (generation === saveGeneration.current) { setSaveFailed(false); setSaveStatus(saved ? 'saved' : 'failed'); }
      if (saved) {
        const commitSeq = nextEnqueueSeq.current;
        change.commitSeq = commitSeq;
        committedStudySettings.current.push(change);
        if (Object.prototype.hasOwnProperty.call(changes, 'vocabulary')) committedVocabularyPreferences.current.push({ owner, before: beforeVocabulary, after: structuredClone(current.settings.vocabulary), commitSeq });
        const next = cloneScope(stateRef.current, ['settings', 'plans', 'activePlanId']);
        applyCommittedVocabulary(next, owner);
        stateRef.current = next;
        setState(next);
        acknowledgeSaved(current, collections);
        setPlansRevision(value => value + 1);
      }
      return saved;
      } finally {
        endSaveOp(opSeq);
      }
    });
    saveQueue.current = operation;
    return operation;
  }, [toast, ensureAccountModule, ensureQuestionBank]);

  const loadVocabularyCatalog = useCallback((bookId, options = {}) => {
    const key = JSON.stringify([bookId || 'metadata', options.unitId, [...(options.entryIds || [])].sort()]);
    if (options.force) vocabularyCatalogReads.current.delete(key);
    if (vocabularyCatalogReads.current.has(key)) return vocabularyCatalogReads.current.get(key);
    const read = (async () => {
      const { VOCABULARY_CATALOG, loadReleasedVocabulary, loadReleasedVocabularyTeaching, VocabularyScopeUnavailableError, genericWordbook } = await import('./fieldbookVocabulary');
      const merge = (key, values) => {
        const identity = item => key === 'units' ? `${item.bookId}:${item.id}` : item.id;
        const rows = new Map(normalizeVocabularyIdentities(VOCABULARY_CATALOG[key]).map(item => [identity(item), item]));
        normalizeVocabularyIdentities(values).forEach(item => rows.set(identity(item), key === 'books' ? genericWordbook(item) : item));
        VOCABULARY_CATALOG[key] = [...rows.values()];
      };
      const owner = accountId();
      const epoch = loadEpoch.current;
      let releasedCatalogue;
      try {
        releasedCatalogue = await requestTimeout(loadReleasedVocabulary({ bookId, ...options }));
      } catch {
        if (options.unitId || options.entryIds?.length) {
          try {
            const teaching = await loadReleasedVocabularyTeaching({bookId, ...options, allowMissingEntryIds: true});
            if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
            merge('books', teaching.books); merge('units', teaching.units);
          } catch (error) {
            if (!(error instanceof VocabularyScopeUnavailableError)) throw error;
          }
        }
      }
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
      if(releasedCatalogue) {
        releasedCatalogue=normalizeVocabularyIdentities(releasedCatalogue);
        const completeBooks=new Set(releasedCatalogue.books.filter(book=>book.contentStatus==='complete').map(book=>book.id));
        const starterUnits=new Set(VOCABULARY_CATALOG.units.filter(unit=>completeBooks.has(unit.bookId)&&unit.kind==='starter').map(unit=>unit.id));
        VOCABULARY_CATALOG.memberships=VOCABULARY_CATALOG.memberships.filter(member=>!starterUnits.has(member.unitId));
        VOCABULARY_CATALOG.units=VOCABULARY_CATALOG.units.filter(unit=>!(completeBooks.has(unit.bookId) && unit.kind==='starter'));
        merge('books',releasedCatalogue.books);
        // Metadata already includes group membership; expose accurate counts before a book is opened.
        merge('units',releasedCatalogue.units); merge('memberships',releasedCatalogue.memberships);
        if(bookId || options.entryIds?.length) {
          const memberships=releasedCatalogue.memberships.filter(row=>row.bookId===bookId);
          const entryIds=new Set(memberships.map(row=>row.entryId));
          merge('memberships',memberships);merge('entries',releasedCatalogue.entries);merge('units',releasedCatalogue.units.filter(row=>row.bookId===bookId));
        }
      }
      if (!releasedCatalogue) {
        const scopes = options.unitId && options.entryIds?.length
          ? [{...options, entryIds: undefined}, {...options, unitId: undefined}]
          : [options];
        for (const scope of scopes) {
          let offset = 0;
          do {
            const result = await requestTimeout(readVocabularyCatalog({ bookId, ...scope, offset, limit: 500 }));
            if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) throw new Error('Account load superseded');
            merge('entries', result.entries); merge('books', result.books); merge('units', result.units); merge('memberships', result.memberships);
            offset = result.nextOffset;
          } while (offset !== null);
        }
        if (options.unitId) {
          const group = VOCABULARY_CATALOG.units.find(row => row.bookId === bookId && row.id === options.unitId);
          if (!group) throw new Error('Vocabulary group is unavailable.');
          const members = VOCABULARY_CATALOG.memberships.filter(row => row.bookId === bookId && row.unitId === options.unitId);
          const expected = group.entryIds || members.map(row => row.entryId);
          const entries = new Set([...VOCABULARY_CATALOG.entries, ...stateRef.current.vocabulary].map(row => row.id));
          if (expected.some(id => !entries.has(id) || !members.some(row => row.entryId === id)) || members.length < Number(group.entryCount || group.totalSourceWords || 0)) throw new Error('Vocabulary group content is incomplete.');
        }
      }
      setVocabularyCatalogRevision(revision => revision + 1);
      return true;
    })().catch(error => { vocabularyCatalogReads.current.delete(key); throw error; });
    vocabularyCatalogReads.current.set(key, read);
    return read;
  }, []);

  const scheduleDraftPersist = useCallback(() => {
    const currentOwner = accountId();
    const dirty = Object.values(draftStatusesRef.current).filter(
      (tracked: any) => tracked && (!tracked.key || tracked.key.startsWith(`[${JSON.stringify(currentOwner)},`)) && (tracked.status === 'unsaved' || tracked.status === 'failed'),
    );
    if (!dirty.length) return;
    const updated = { ...draftStatusesRef.current };
    let transitioned = false;
    dirty.forEach((tracked: any) => {
      const currentStamp = JSON.stringify(draftScopeValue(stateRef.current, tracked.id, tracked.promptKey));
      if (currentStamp !== tracked.stamp) return;
      updated[tracked.key] = { ...tracked, status: 'pending', queued: false };
      transitioned = true;
    });
    if (!transitioned) return;
    draftStatusesRef.current = updated;
    setDraftStatuses(updated);
    if (draftTimer.current) window.clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(() => {
      draftTimer.current = null;
      const needsSave = Object.values(draftStatusesRef.current).some(
        (tracked: any) => tracked && (tracked.status === 'pending' || tracked.status === 'unsaved' || tracked.status === 'failed') && !tracked.queued,
      );
      if (!needsSave) return;
      queueSave(stateRef.current, true, false, { collections: ['drafts'] });
    }, 1500);
  }, [persistNow]);

  const flushDraftPersist = useCallback(() => {
    if (!draftTimer.current) return null;
    window.clearTimeout(draftTimer.current);
    draftTimer.current = null;
    return persistNow(undefined, { collections: ['drafts'] });
  }, [persistNow]);

  useEffect(() => {
    const onUnload = () => flushDraftPersist();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [flushDraftPersist]);

  const activeSkill = ['writing','speaking','reading','listening'].includes(state.settings.activeSkill) ? state.settings.activeSkill : 'writing';

  const standaloneQuestionId = accountRoute === '/write' ? new URLSearchParams(accountLocation.search).get('questionId') : null;
  const standaloneWriting = Boolean(standaloneQuestionId);
  const activePlan = state.plans.find(item => item.id === state.activePlanId);
  const plannedWritingId = activePlan && ['1', '2', 'writing-mock'].includes(String(activePlan.kind))
    ? activePlan.target?.questionId || activePlan.questionId : null;
  const writingQuestionId = standaloneQuestionId || (accountRoute === '/write' ? plannedWritingId : null) || selectedQuestionId;
  const selectedQuestion =
    state.questions.find((q) => String(q.id) === String(writingQuestionId)) ||
    state.questions[0] ||
    FALLBACK_QUESTIONS[0];

  const plannedSpeaking = accountRoute.startsWith('/speak') && activePlan?.status === 'in_progress' && planMatchesSkill(activePlan, 'speaking')
    ? activePlan : null;
  const speakingTopicId = plannedSpeaking?.target?.questionId || plannedSpeaking?.questionId || selectedTopicId;
  const selectedTopic =
    (speakingTopicId && state.speakingTopics.find((t) => String(t.id) === String(speakingTopicId))) ||
    state.speakingTopics[0] ||
    null;
  const deskPart = plannedSpeaking?.target?.part || deskPartOverride || String(selectedTopic?.part || '2');

  const currentDeskMode = useCallback(() => {
    if (standaloneWriting) return 'full';
    return (activePlan ? inferredDeskMode(activePlan) : null) || activeDeskMode || 'full';
  }, [standaloneWriting, activePlan, activeDeskMode]);

  const openModal = useCallback((name: string | null) => setModal((name ?? null) as ModalName), []);
  const closeModal = useCallback(() => { if (!completingAttempt.current) setModal(null); }, []);

  const setSkill = useCallback(
    (skill: string, path?: string | false) => {
      if (!['writing', 'speaking','reading','listening'].includes(skill)) return;
      persist((draft) => {
        draft.settings.activeSkill = skill;
      }, { collections: ['profile'] });
      if (typeof path === 'string' && path) navigate(path);
    },
    [navigate, persist],
  );

  const setWritingDraft = useCallback(
    (id: string, text: string, extra?: object) => {
      const current = normalizeDraft(stateRef.current.drafts[id]);
      const patch = Object.assign({}, extra || {});
      if (Object.prototype.hasOwnProperty.call(patch, 'sections') && patch.sections != null) {
        patch.sections = normalizeDraft({ sections: patch.sections }).sections;
      }
      const next = normalizeDraft(
        Object.assign({}, current, patch, {
          text: text == null ? current.text : String(text),
        }),
      );
      if (JSON.stringify(current) === JSON.stringify(next)) return false;
      stateRef.current = {
        ...stateRef.current,
        drafts: {
          ...stateRef.current.drafts,
          [id]: next,
        },
      };
      markDraftEdited(id, current, next);
      saveGeneration.current += 1;
      writeDraftRecoveryEntry(accountId(), id, next);
      setSaveStatus('saving');
      setState((prev) => ({
        ...prev,
        drafts: {
          ...prev.drafts,
          [id]: next,
        },
      }));
      return true;
    },
    [],
  );

  const setSpeakingDraft = useCallback((topicId: string, patch: object) => {
    const current = normalizeDraft(stateRef.current.drafts[topicId]);
    const next = updateSpeakingResponse(current, patch);
    if (JSON.stringify(current) === JSON.stringify(next)) return false;
    stateRef.current = {
      ...stateRef.current,
      drafts: {
        ...stateRef.current.drafts,
        [topicId]: next,
      },
    };
    markDraftEdited(topicId, current, next);
    saveGeneration.current += 1;
    writeDraftRecoveryEntry(accountId(), topicId, next);
    setSaveStatus('saving');
    setState((prev) => ({ ...prev, drafts: { ...prev.drafts, [topicId]: next } }));
    return true;
  }, []);

  const repairAssessments = useCallback(async (draft) => {
    const hasAssessments = Array.isArray(draft.assessments) && draft.assessments.length > 0;
    const hasSessionAssessments = Array.isArray(draft.sessions) && draft.sessions.some((s) => s.assessmentId);
    if (!hasAssessments && !hasSessionAssessments) return;
    const { parseAssessmentFile, resolveAssessmentEssay, syncAssessmentErrors } = await import('../domain/assessment');
    const assessmentIds = new Set(draft.assessments.map((a) => a.id));
    draft.sessions.forEach((session) => {
      if (session.assessmentId && !assessmentIds.has(session.assessmentId)) session.assessmentId = null;
    });
    draft.assessments.forEach((assessment) => {
      const source = assessment.rawText || assessment.text || '';
      const parsed = source ? parseAssessmentFile(source, assessment.filename) : assessment;
      Object.assign(assessment, parsed, {
        id: assessment.id || crypto.randomUUID(),
        date: assessment.date || new Date().toISOString(),
        sessionId: assessment.sessionId || parsed.sessionId || null,
      });
      const linked = assessment.sessionId && draft.sessions.find((s) => s.id === assessment.sessionId);
      if (linked) {
        assessment.practiceMode = linked.practiceMode || 'unknown';
        assessment.targetErrorIds = linked.targetErrorIds || assessment.targetErrorIds || [];
        assessment.skill = linked.skill;
        assessment.part = linked.part;
        if (['overview', 'outline', 'compare', 'body'].includes(linked.practiceMode)) assessment.rewriteTooShort = false;
        linked.assessmentId = assessment.id;
        assessment.missingEssay = false;
        syncAssessmentErrors(draft, assessment, linked);
        return;
      }
      const resolution = resolveAssessmentEssay(draft, parsed);
      if (resolution.session) {
        assessment.sessionId = resolution.session.id;
        assessment.missingEssay = false;
        resolution.session.assessmentId = assessment.id;
        syncAssessmentErrors(draft, assessment, resolution.session);
      } else {
        assessment.missingEssay = true;
        syncAssessmentErrors(draft, assessment, null);
      }
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadEpoch.current += 1;
    clearCommittedRefs();
    acceptedPlanningRows.current.clear();
    draftStatusesRef.current = {};
    setDraftStatuses({});
    setRecoveryDrafts(null);
    hydratedCollections.current.clear();
    moduleReads.current.clear(); bankReads.current.clear(); vocabularyCatalogReads.current.clear();
    vocabularyTeachingReads.current.clear(); vocabularyTeachingIds.current.clear(); vocabularyAllPrepared.current = false;
    setBooted(false);
    (async () => {
      let draft;
      setLoadError('');
      const finishTiming = timeOperation('workspace');
      const prefetchModules = accountRoute === '/' || accountRoute === '/today' || accountRoute === '/planning' || accountRoute.startsWith('/settings')
        ? ['planning', 'vocabularyCore']
        : accountRoute.startsWith('/vocabulary') ? [/^\/vocabulary\/(progress|import)(?:\/|$)/.test(accountRoute)?'vocabulary':'vocabularyCore']
        : /^\/(reading|listening)/.test(accountRoute) ? ['receptive']
        : accountRoute.startsWith('/write') || accountRoute.startsWith('/speak') ? ['productive']
        : accountRoute.startsWith('/review') ? ['productive','vocabulary']
        : accountRoute === '/stories' ? ['productive']
        : accountRoute === '/progress' ? ['productive','vocabulary','receptive'] : [];
      const prefetchBanks = accountRoute.startsWith('/write') ? ['writing'] : accountRoute.startsWith('/speak') || accountRoute === '/stories' ? ['speaking'] : [];
      try { draft = await hydrateState({modules:[], prefetchModules, prefetchBanks}); } catch {
        finishTiming(true);
        if (!cancelled) setLoadError('Could not load your workspace. Check your connection and retry.');
        return;
      }
      if (cancelled) return;
      finishTiming();
      const statuses = getCollectionStatuses();
      if (statuses) Object.entries(statuses).forEach(([key, status]) => { if (status === 'ready') hydratedCollections.current.add(key); });
      const moduleReady = (module, keys) => !statuses || (module === 'planning' ? Array.isArray(draft.planningEvidence) : keys.every(key => statuses[key] === 'ready') && (module !== 'productive' || statuses.drafts === 'ready'));
      Object.entries(ACCOUNT_MODULES).forEach(([module,keys]) => {
        const ready = moduleReady(module, keys);
        if (ready) moduleReads.current.set(module, Promise.resolve(draft));
      });
      setModuleStatus(Object.fromEntries(Object.entries(ACCOUNT_MODULES).map(([module,keys]) => [module, moduleReady(module, keys) ? 'ready' : 'unloaded'])));
      setBankStatus({writing:draft.questions.length?'ready':'unloaded',speaking:draft.speakingTopics.length?'ready':'unloaded'});
      lastSaved.current = structuredClone(draft);
      const correctedSpellings = (draft.vocabulary?.length || draft.vocabularyStates?.length)
        ? (await import('./fieldbookVocabulary')).resolveRegionalSpellingWrongWords(draft)
        : [];
      if (cancelled) return;
      const recovery = !statuses || statuses.drafts === 'ready' ? readDraftRecovery(accountId()) : null;
      recoveryOfferVersions.current = recovery?.versions;
      const changedDrafts = recovery ? differentDrafts(recovery.drafts, draft.drafts) : {};
      if (Object.keys(changedDrafts).length) setRecoveryDrafts(changedDrafts);
      if (!statuses) {
        await repairAssessments(draft);
        if (cancelled) return;
        // Source metadata must replace editorial starter groups before reserving
        // any wordbook task. The schedule flow performs that async load.
        if (!draft.wordbookEnrollments?.length) {
          const { ensurePlans } = await import('../lib/planTemplates');
          if (cancelled) return;
          ensurePlans(draft, draft.settings.activeSkill || 'writing', null);
        }
      }
      if (!cancelled) {
        setSelectedQuestionId(String((draft.questions[0] || FALLBACK_QUESTIONS[0]).id));
        if (draft.speakingTopics[0]) setSelectedTopicId(String(draft.speakingTopics[0].id));
        stateRef.current = draft;
        setState(draft);
        setPlansRevision(value => value + 1);
        setBooted(true);
        if (correctedSpellings.length) void persistNow(draft);
        const params = new URLSearchParams(location.search);
        const filename = params.get('assessmentFile');
        if (filename && /^assessment-[A-Za-z0-9._-]+\.md$/.test(filename)) {
          try {
            const response = await fetch(filename, { cache: 'no-store' });
            if (!response.ok) throw new Error('assessment');
            const text = await response.text();
            await ensureCompleteAccount();
            if (cancelled) return;
            const { importAssessmentText } = await import('../domain/assessment');
            if (cancelled) return;
            draft = cloneScope(stateRef.current, ['sessions', 'assessments', 'errors', 'plans', 'activePlanId', 'settings', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities']);
            const result = importAssessmentText(draft, text, filename);
            if (result.invalid) {
              toast(result.reason);
            } else {
              if (!await persistNow(draft)) { toast('Could not save imported feedback. Retry the import.'); return; }
              history.replaceState({}, '', location.pathname);
              if (result.assessment) {
                navigate(`/review/${result.assessment.id}`);
                toast(
                  result.session
                    ? result.assessment.skill === 'speaking'
                      ? 'Score imported and linked to that transcript.'
                      : 'Score imported and linked to that essay.'
                    : result.assessment.skill === 'speaking'
                      ? 'Score imported, but the transcript was not found.'
                      : 'Score imported, but the essay was not found.',
                );
              }
            }
          } catch {
            toast('Could not read the score file. Put the markdown in this folder.');
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadGeneration]);

  const chooseQuestion = useCallback(
    (id: string, { planned = false } = {}) => {
      setSelectedQuestionId(String(id));
      navigate(planned ? '/write' : `/write?${new URLSearchParams({ questionId: String(id) })}`);
    },
    [navigate],
  );

  const startSpeakingPractice = useCallback(
    (topicId: string | null, part: string, storyId?: string) => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      const topics = stateRef.current.speakingTopics || [];
      let topic = topicId ? topics.find((t) => String(t.id) === String(topicId)) : null;
      if (!topic) {
        const wanted = String(part || '2');
        const pool =
          wanted === '3'
            ? topics.filter((t) => Number(t.part) === 2)
            : topics.filter((t) => String(t.part) === wanted);
        const usable = pool.filter((t) => !t.incomplete);
        const list = usable.length ? usable : pool.length ? pool : topics;
        topic = list.length ? list[Math.floor(Math.random() * list.length)] : null;
      }
      const resolvedPart = String(part || (topic && topic.part) || '2');
      if (topic && normalizeDraft(stateRef.current.drafts[topic.id]).targetPrompt) {
        setSpeakingDraft(topic.id, { targetPrompt: undefined });
        scheduleDraftPersist();
      }
      if (topic) setSelectedTopicId(String(topic.id));
      setDeskPart(resolvedPart);
      setQuestionIndex(0);
      if (storyId && topic && Number(topic.part) === 2) {
        const story = (stateRef.current.stories || []).find((item) => item.id === storyId);
        if (story && alive.current && accountId() === owner && epoch === loadEpoch.current) {
          const ids = Array.from(new Set((story.topicIds || []).concat([topic.id])));
          const notes = [
            story.title && `Title: ${story.title}`,
            story.people && `People: ${story.people}`,
            story.place && `Place: ${story.place}`,
            story.time && `Time: ${story.time}`,
            story.event && `Event: ${story.event}`,
            story.feeling && `Feeling: ${story.feeling}`,
          ]
            .filter(Boolean)
            .join('\n');
          const prompt = speakingPrompts(topic, resolvedPart)[0];
          const nextState = {
            ...stateRef.current,
            stories: structuredClone(stateRef.current.stories || []),
            drafts: { ...stateRef.current.drafts },
          };
          updateStory(nextState, story.id, { topicIds: ids });
          const currentDraft = normalizeDraft(nextState.drafts[topic.id]);
          const nextDraft = updateSpeakingResponse(currentDraft, { ...(prompt || {}), notes });
          nextState.drafts[topic.id] = nextDraft;
          markDraftEdited(topic.id, currentDraft, nextDraft);
          saveGeneration.current += 1;
          writeDraftRecoveryEntry(owner, topic.id, nextDraft);
          void persistNow(nextState, { collections: ['stories', 'drafts'] });
        }
      }
      if (alive.current && accountId() === owner && epoch === loadEpoch.current) navigate('/speak');
    },
    [navigate, persistNow, scheduleDraftPersist, setSpeakingDraft],
  );

  const legacyStartPlan = useCallback(
    (planId: string) => {
      const draft = stateRef.current;
      const plan = draft.plans.find((item) => item.id === planId);
      if (!plan) return;
      const attachPlan = (questionId, skill) => {
        if (!questionId) return;
        const existing = normalizeDraft(stateRef.current.drafts[questionId]);
        const extra = { practiceMode: inferredDeskMode(plan) || 'full', targetErrorIds: [...new Set([...(existing.targetErrorIds || []), ...(plan.targetErrorIds || [])])] };
        if (skill === 'speaking') setSpeakingDraft(questionId, extra);
        else setWritingDraft(questionId, existing.text, extra);
        persistNow();
      };
      if (plan.status === 'completed') {
        const skill = String(plan.kind).startsWith('reading') ? 'reading' : String(plan.kind).startsWith('listening') ? 'listening' : null;
        if (skill && plan.linkedSessionId) navigate(plan.kind === 'listening-intensive' ? receptivePlanPath(plan, skill) : `/${skill}/review/${plan.linkedSessionId}`);
        else navigate(skill ? `/review?skill=${skill}` : '/review');
        return;
      }
      if (/^(reading|listening)-/.test(String(plan.kind))) {
        const skill = String(plan.kind).startsWith('reading') ? 'reading' : 'listening';
        domainStartPlan(draft, planId);
        draft.settings.activeSkill = skill;
        persistNow(draft);
        setActiveDeskMode(inferredDeskMode(plan));
        navigate(receptivePlanPath(plan, skill));
        return;
      }
      domainStartPlan(draft, planId);
      persistNow(draft);
      setActiveDeskMode(inferredDeskMode(plan));
      if (plan.deskMode === 'timed' || inferredDeskMode(plan) === 'timed' || plan.kind === 'writing-mock' || plan.kind === 'speaking-mock') {
        toast('Use the exam time. Start the timer.');
      }
      if (plan.kind === 'review') {
        navigate('/review');
        return;
      }
      if (plan.kind === 'vocabulary') {
        setVocabularyDueOnly(true);
        void import('./fieldbookVocabulary').then(({ dueVocabulary }) => {
          setVocabularyDueAtVisit(dueVocabulary(draft).length);
        });
        navigate('/vocabulary/review');
        return;
      }
      if (plan.kind === 'stories') {
        draft.settings.activeSkill = 'speaking';
        persistNow(draft);
        if (plan.storyId && plan.questionId) {
          startSpeakingPractice(plan.questionId, '2', plan.storyId);
          return;
        }
        navigate('/stories');
        return;
      }
      if (plan.kind === 'speaking-mock') {
        draft.settings.activeSkill = 'speaking';
        persistNow(draft);
        const stage = plan.stage || 'p1';
        const part = stage === 'p1' ? '1' : stage === 'p3' ? '3' : '2';
        const topic = plan.questionId
          ? (draft.speakingTopics || []).find((item) => String(item.id) === String(plan.questionId))
          : selectSpeakingTopic(draft, part === '3' ? '2' : part, draft.speakingTopics);
        if (topic && !plan.questionId) {
          plan.questionId = String(topic.id);
          persistNow(draft);
        }
        startSpeakingPractice(topic && topic.id, part);
        attachPlan(topic && topic.id, 'speaking');
        return;
      }
      if (String(plan.kind).startsWith('speaking')) {
        const part = plan.kind === 'speaking-p1' ? '1' : plan.kind === 'speaking-p3' ? '3' : '2';
        draft.settings.activeSkill = 'speaking';
        persistNow(draft);
        const topic = plan.questionId
          ? (draft.speakingTopics || []).find((item) => String(item.id) === String(plan.questionId))
          : selectSpeakingTopic(draft, part, draft.speakingTopics);
        startSpeakingPractice(topic && topic.id, part);
        attachPlan(topic && topic.id, 'speaking');
        return;
      }
      draft.settings.activeSkill = 'writing';
      persistNow(draft);
      let wantedKind = plan.kind;
      if (plan.kind === 'writing-mock') {
        setActiveDeskMode('timed');
        wantedKind = (plan.stage || 'task1') === 'task2' ? '2' : '1';
      }
      const picked = plan.questionId && plan.kind !== 'writing-mock'
        ? draft.questions.find((q) => String(q.id) === String(plan.questionId))
        : selectWritingQuestion(draft, wantedKind, draft.questions);
      chooseQuestion((picked || draft.questions[0] || FALLBACK_QUESTIONS[0]).id, { planned: true });
      attachPlan((picked || draft.questions[0] || FALLBACK_QUESTIONS[0]).id, 'writing');
    },
    [chooseQuestion, navigate, persistNow, startSpeakingPractice, toast],
  );

  const mutatePlans = useCallback((mutate, options?: { onError?: (message: string) => void; onErrorDetail?: (detail: remoteModule.SaveErrorDetail) => void }, readOnlyEvidence = false) => {
    if (completingAttempt.current) return Promise.resolve(false);
    const owner=accountId();const epoch=loadEpoch.current;const generation=++saveGeneration.current;
    const opSeq = beginSaveOp();
    planningErrorCodeRef.current = null;
    pendingAutomaticSave.current=null;setSaveStatus('saving');
    const operation=saveQueue.current.catch(()=>{}).then(async()=>{
      try {
      if(!alive.current||accountId()!==owner||epoch!==loadEpoch.current)return false;
      const statuses=getCollectionStatuses();
      if(statuses && (statuses.plans!=='ready'||statuses.profile!=='ready'))throw new Error('Your plan is still loading. Retry shortly.');
      let current,before,beforeActivePlanId,beforeActiveSkill,source;
      do {
        source=stateRef.current;
        current=cloneScope(source,['plans','activePlanId','settings']);
        if(readOnlyEvidence)applyCommittedPlans(current,owner);else applyCommittedVocabulary(current,owner);
        before=structuredClone(current.plans);beforeActivePlanId=current.activePlanId;beforeActiveSkill=current.settings.activeSkill;
        await mutate(current);
        if(!alive.current||accountId()!==owner||epoch!==loadEpoch.current)return false;
        // Evidence can change while a browser-friendly scan yields. Rebase before saving its proposals.
      } while(readOnlyEvidence && source!==stateRef.current);
      const change={owner,epoch,before,after:structuredClone(current.plans),beforeActivePlanId,afterActivePlanId:current.activePlanId,beforeActiveSkill,afterActiveSkill:current.settings.activeSkill,commitSeq:nextEnqueueSeq.current};
      if(JSON.stringify(before)===JSON.stringify(change.after)&&beforeActivePlanId===change.afterActivePlanId&&beforeActiveSkill===change.afterActiveSkill){if(generation===saveGeneration.current)setSaveStatus('saved');planningErrorCodeRef.current = null;return true;}
      const collections=readySaveCollections()?.filter(key=>key==='profile'||key==='plans');
      let saved=false;
      let capturedDetail: remoteModule.SaveErrorDetail | null = null;
      let capturedMessage = '';
      const emitFeedback = saveFeedback(options);
      const reportFeedback = (message: string) => {
        capturedMessage = message;
        emitFeedback(message);
      };
      try{saved=await saveState(current,reportFeedback,{collections,onErrorDetail:detail=>{capturedDetail=detail;options?.onErrorDetail?.(detail);}});}catch(error){saved=false;capturedDetail=classifyError(error);}
      if(!alive.current||accountId()!==owner||epoch!==loadEpoch.current)return false;
      if(!saved){
        const resolved = capturedDetail || classifyError({ message: capturedMessage });
        planningErrorCodeRef.current = resolved.code;
        if(!capturedDetail) options?.onErrorDetail?.(resolved);
      } else {
        planningErrorCodeRef.current = null;
      }
      if(generation===saveGeneration.current){setSaveFailed(!saved && !options?.onError);setSaveStatus(saved?'saved':'failed');}
      if(saved){
        change.commitSeq=nextEnqueueSeq.current;
        committedPlanChanges.current.push(change);
        const next=cloneScope(stateRef.current,['plans','activePlanId','settings']);
        if(readOnlyEvidence)applyCommittedPlans(next,owner);else applyCommittedVocabulary(next,owner);
        stateRef.current=next;setState(next);acknowledgeSaved(current,collections);
        setPlansRevision(value => value + 1);
      }
      return saved;
      } finally {
        endSaveOp(opSeq);
      }
    }).catch(error=>{planningErrorCodeRef.current = classifyError(error).code;if(alive.current&&accountId()===owner&&epoch===loadEpoch.current&&generation===saveGeneration.current){setSaveStatus('failed');setSaveFailed(!options?.onError);}throw error;});
    saveQueue.current=operation;return operation;
  },[toast]);

  const refreshUnifiedPlans = useCallback(async(options?)=>{
    try {
      await Promise.all(['planning','vocabularyCore'].map(module=>ensureAccountModule(module,{entryIds:[]})));
      if(stateRef.current.wordbookEnrollments?.length)await loadVocabularyCatalog();
    } catch (error) {
      planningErrorCodeRef.current = classifyError(error).code;
      throw error;
    }
    const { ensureUnifiedPlansAsync, describeScheduleChanges } = await import('../lib/planTemplates');
    let changes = [];
    const saved = await mutatePlans(async draft=>{
      const before = structuredClone(draft.plans);
      await ensureUnifiedPlansAsync(draft);
      changes = describeScheduleChanges(before, draft.plans).filter(change =>
        change.changeType !== 'unchanged' && (change.changeType !== 'updated' || change.from !== change.to ||
          change.status !== change.previousStatus || change.fromMinutes !== change.toMinutes || change.requirementsChanged));
      // Resolve source material when a task starts; the overview needs no passage,
      // question-bank or audio requests and must not hold the save queue on them.
    },options,true);
    if (saved && changes.length) options?.onChanges?.(changes);
    return saved;
  },[ensureAccountModule,mutatePlans,loadVocabularyCatalog,ensureQuestionBank]);

  async function bindCurrentPlanTargets(draft, planIds?: Set<string>) {
    if(draft.wordbookEnrollments?.length)await loadVocabularyCatalog();
    const { bindStudyPlanTargets } = await import('../lib/planTargets');
    await bindStudyPlanTargets(draft,{
      bank:ensureQuestionBank,catalog:loadExamCatalog,section:loadExamSections,
      vocabulary:async(bookId,unitId)=>{await loadVocabularyCatalog(bookId,{unitId});draft.vocabulary=stateRef.current.vocabulary;},
    },{planIds});
  }

  const changePlan = useCallback((planId,action,options?)=>mutatePlans(async draft=>{
    const { mutateStudyPlan } = await import('../lib/planTemplates');
    mutateStudyPlan(draft,planId,action);
    if(['replace','add','duplicate','resize'].includes(action.type))await bindCurrentPlanTargets(draft);
  },options),[mutatePlans,loadVocabularyCatalog,ensureQuestionBank]);

  const saveBacklogPreview = useCallback((preview,options?)=>mutatePlans(async draft=>{
    const { applyBacklogPreview } = await import('../lib/planTemplates');
    applyBacklogPreview(draft,preview);
  },options),[mutatePlans]);

  const startPlan = useCallback(async(planId:string, options={})=>{
    const owner=accountId();const epoch=loadEpoch.current;
    const accountLocation = latestAccountLocation.current;
    const taskSource = ['/planning','/today','/'].includes(accountLocation.pathname);
    const sourceHash = taskSource ? `#task-${planId}` : accountLocation.hash;
    const sourceUrl = safeVocabularyReturn(studySourceUrl(accountLocation, sourceHash), '/vocabulary');
    const sourceAddress = new URL(sourceUrl, 'https://fieldbook.local');
    const returnState = vocabularyForwardState({...accountLocation, search:sourceAddress.search, hash:sourceAddress.hash});
    const sourceHistoryIndex = window.history.state?.idx;
    const sourceHistoryKey = window.history.state?.key;
    const openVocabularyTask = path => {
      // A delayed start may finish after the learner leaves. Keep its saved progress,
      // but only navigate while the original router and browser entry are still owned.
      if(latestAccountLocation.current.key!==accountLocation.key
        || window.history.state?.idx!==sourceHistoryIndex
        || window.history.state?.key!==sourceHistoryKey)return;
      // Back pops this owned source entry. Replace its hash before pushing practice,
      // so successful completion can still render the exact historical task.
      if(taskSource && sourceUrl!==accountLocation.pathname+accountLocation.search+accountLocation.hash)navigate(sourceUrl,{replace:true,state:accountLocation.state});
      navigate(path,{state:returnState});
    };
    rememberVocabularyPosition(sourceUrl, `task-${planId}`);
    rememberVocabularyPosition(accountLocation.pathname + accountLocation.search + accountLocation.hash, `task-${planId}`);
    let noLongerDue = false;
    let dynamicReviewCapacity: number | undefined;
    let plan=structuredClone(stateRef.current.plans.find(row=>row.id===planId));
    if(!plan)throw new Error('Task is unavailable. Reload your plan.');
    const { upcomingReviewTime } = await import('../lib/planTemplates');
    if(!alive.current||owner!==accountId()||epoch!==loadEpoch.current)return false;
    const available = upcomingReviewTime(plan);
    if (available) throw new Error(`This review is expected from ${available.toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}. It remains on your plan.`);
    const skill=plan.skill || (String(plan.kind).startsWith('reading')?'reading':String(plan.kind).startsWith('listening')?'listening':String(plan.kind).startsWith('speaking')||plan.kind==='stories'?'speaking':plan.kind==='vocabulary'?'vocabulary':'writing');
    const openExamTask = (path: string) => {
      if(latestAccountLocation.current.key!==accountLocation.key
        || window.history.state?.idx!==sourceHistoryIndex
        || window.history.state?.key!==sourceHistoryKey)return;
      const origin = safeExamReturn(studySourceUrl(accountLocation, sourceHash), `/${skill}`);
      const destination = new URL(withExamReturn(path, origin), 'https://fieldbook.local');
      destination.searchParams.set('planId', planId);
      if(taskSource && origin!==accountLocation.pathname+accountLocation.search+accountLocation.hash)navigate(origin,{replace:true,state:accountLocation.state});
      navigate(destination.pathname + destination.search + destination.hash, {state:{examReturn:{owner,url:origin,sourceUrl:origin,index:sourceHistoryIndex}}});
    };
    if(plan.status==='skipped')throw new Error('Restore this task before starting it.');
    if(plan.status==='completed'){
      if(plan.kind==='vocabulary'&&plan.linkedSessionId)openVocabularyTask(`/vocabulary/history/${encodeURIComponent(plan.linkedSessionId)}?${new URLSearchParams({returnTo:sourceUrl})}`);
      else if ((skill === 'reading' || skill === 'listening') && plan.linkedSessionId) openExamTask(plan.kind === 'listening-intensive' ? receptivePlanPath(plan, skill) : `/${skill}/review/${encodeURIComponent(plan.linkedSessionId)}`);
      else legacyStartPlan(planId);
      return true;
    }
    if(plan.kind==='stories'){
      await Promise.all([ensureAccountModule('productive'),ensureQuestionBank('speaking',Boolean(options.force))]);
      if(!alive.current||owner!==accountId()||epoch!==loadEpoch.current)return false;
      if(!stateRef.current.stories.length){navigate('/stories');return true;}
      legacyStartPlan(planId);return true;
    }
    const initial=JSON.stringify(plan);
    await ensureAccountModule(skill==='vocabulary'?'vocabularyCore':['reading','listening'].includes(skill)?'receptive':'productive');
    let target=plan.target;
    if(skill==='writing'||skill==='speaking') {
      if(plan.kind==='review'){
        target=target||{type:'error-review',errorIds:(plan.targetErrorIds||[])};
        if(!target.errorIds?.length||target.errorIds.some(id=>!stateRef.current.errors.some(error=>error.id===id)))throw new Error('The selected review is unavailable. Replace the task or retry.');
      } else {
        const bank=await ensureQuestionBank(skill,Boolean(options.force));
        if(plan.kind==='writing-mock' && (!bank.some(question=>String(question.type)==='1')||!bank.some(question=>String(question.type)==='2')))throw new Error('Both writing mock questions must be available. Retry loading the bank.');
        if(plan.kind==='speaking-mock' && (!bank.some(topic=>String(topic.part)==='1'&&!topic.incomplete)||!bank.some(topic=>String(topic.part)==='2'&&!topic.incomplete)))throw new Error('Both speaking mock topics must be available. Retry loading the bank.');
        const stagePart=plan.kind==='speaking-mock'?(plan.stage==='p3'?'3':plan.stage==='p2'?'2':'1'):plan.kind.slice(-1);
        const kind=plan.kind==='writing-mock'?(plan.stage==='task2'?'2':'1'):plan.kind;
        const wanted=target?.questionId||plan.questionId;
        const topicPart=stagePart==='3'?'2':stagePart;
        const candidates=bank.filter(row=>skill==='writing'?String(row.type)===kind:String(row.part)===topicPart&&!row.incomplete).slice().sort((a,b)=>String(a.id).localeCompare(String(b.id)));
        const question=wanted?bank.find(row=>String(row.id)===String(wanted)):candidates[0];
        if(!question)throw new Error('The selected question is unavailable. Retry loading its bank.');
        target={...target,type:'question',skill,questionId:String(question.id),mode:inferredDeskMode(plan),...(skill==='speaking'?{part:stagePart}:{})};
        if (skill === 'speaking') { const bound = { ...plan, target }; bindSpeakingPlan(bound, question, stagePart, plan.targetPrompt, bank); target = bound.target; if (bound.speakingGroups) plan.speakingGroups = bound.speakingGroups; }
        plan.questionId=String(question.id);
      }
    } else if(skill==='vocabulary'){
      if(target?.type!=='vocabulary')throw new Error('Replace this old vocabulary task to bind a learning batch.');
      const vocab = await import('./fieldbookVocabulary');
      if(target.mode==='learning-batch'){
        const resolvedFromBook=!target.unitId;
        if(!target.unitId){
          await loadVocabularyCatalog();
          const groups=vocab.VOCABULARY_CATALOG.units.filter(unit=>unit.bookId===target.bookId&&unit.kind!=='chapter').slice().sort((a,b)=>(a.order||0)-(b.order||0)||String(a.id).localeCompare(String(b.id)));
          const savedArchived=new Set((stateRef.current.vocabulary||[]).filter(entry=>entry.tags?.includes('archived')).map(entry=>entry.id));
          let localIndex=target.batchOrdinal ?? target.batchIndex ?? 0;let group;
          for(const candidate of groups){
            let count: number | null = null;
            const candidateArchived=new Set(candidate.archivedEntryIds||[]);
            if (Array.isArray(candidate.entryIds) && candidate.entryIds.length > 0) {
              count = candidate.entryIds.filter(id => !candidateArchived.has(id) && !savedArchived.has(id)).length;
            } else if (candidate.entryCount != null || candidate.totalSourceWords != null) {
              count = Math.max(0, Number(candidate.entryCount ?? candidate.totalSourceWords ?? 0) - candidateArchived.size);
            }
            if (count === null) {
              await loadVocabularyCatalog(target.bookId,{unitId:candidate.id});
              const source=vocab.vocabularyLearningSource(stateRef.current,target.bookId,candidate.id);
              if(!source.complete)throw new Error('The wordbook group is unavailable. Retry loading it.');
              count = source.count;
            }
            const total=Math.ceil(count/(target.batchSize||10));
            if(localIndex<total){group=candidate;break;}localIndex-=total;
          }
          if(!group)throw new Error('The wordbook group is unavailable. Retry loading it.');
          target={...target,unitId:group.id,batchIndex:localIndex};
        }
        await loadVocabularyCatalog(target.bookId,{unitId:target.unitId});
        if(resolvedFromBook && !vocab.vocabularyLearningSource(stateRef.current,target.bookId,target.unitId).complete)throw new Error('The wordbook group is unavailable. Retry loading it.');
        let exact=target.cards?.length?target.cards:undefined;
        if(!exact&&target.selectionPolicy==='exact'){
          const source=vocab.vocabularyLearningSource(stateRef.current,target.bookId,target.unitId);
          if(!target.entryIds?.length||!source.complete)throw new Error('The selected words are unavailable. Retry loading this group.');
          exact=target.entryIds.map(entryId=>{
            const entry=source.entries.find(row=>row.id===entryId);
            if(!entry?.senses[0]?.id)throw new Error('A selected word is unavailable. Retry loading this group.');
            return {entryId,senseId:entry.senses[0].id};
          });
        }
        let batch: ReturnType<typeof vocab.buildLearningBatch> | undefined;
        try {
          const candidate = vocab.buildLearningBatch(stateRef.current, target.bookId, target.unitId, target.batchIndex || 0, target.batchSize || 10, target.assessmentMode, exact);
          if (target.cards?.length && target.assessmentMode && candidate.mode !== target.assessmentMode) {
            throw new Error('The saved assessment mode is unavailable for this batch. Retry loading the group or replace the task.');
          }
          batch = candidate;
        } catch (error) {
          // The learning page can preview a verified replacement while the saved task still owns the original targets.
          if (!vocab.previewLearningPlanMeaningUpdate(stateRef.current, { ...plan, target })) throw error;
        }
        if (batch) {
          if (!batch.cards.length) throw new Error('The selected word batch is unavailable. Replace the task or retry.');
          const refs = batch.cards.map(({entryId,senseId})=>({entryId,senseId}));
          if (target.cards?.length && JSON.stringify(target.cards) !== JSON.stringify(refs)) throw new Error('This word batch has changed. Replace the task or retry.');
          const { bookId, unitId, batchIndex, batchSize } = batch.selection;
          target = { ...target, bookId, unitId, batchIndex, batchSize, type: 'vocabulary', mode: 'learning-batch', assessmentMode: batch.mode, cards: refs };
        }
      } else {
        if (target.binding === 'dynamic' || !target.binding && !target.cards?.length) {
          if(!vocab.isAssessedReviewMode(target.assessmentMode))throw new Error('Choose an assessed recall mode.');
          const ids=stateRef.current.vocabulary.filter(entry=>!entry.tags.includes('archived')).map(entry=>entry.id);
          await loadVocabularyCatalog(undefined,{entryIds:ids,force:Boolean(options.force)});
          const capacity=Math.floor(Number(target.batchSize ?? plan.quantity ?? plan.estimatedMinutes ?? 10));
          if(!Number.isSafeInteger(capacity) || capacity<1 || capacity>10000)throw new Error('The planned review capacity must be between 1 and 10,000 cards.');
          dynamicReviewCapacity=capacity;
        } else {
          await loadVocabularyCatalog(undefined,{entryIds:[...new Set((target.cards||[]).map(ref=>ref.entryId))],force:Boolean(options.force)});
          target={...target,binding:'frozen'};
        }
        if (dynamicReviewCapacity===undefined) {
          if (!isVocabularySessionSelection({kind:'planned-review',planId,cards:target.cards})) throw new Error('The planned review target is invalid. Return to Planning and retry.');
          const vocabulary=[...new Map([...vocab.VOCABULARY_CATALOG.entries,...stateRef.current.vocabulary].map(entry=>[entry.id,entry])).values()];
          const cards=vocab.getVocabularyReviewQueue({...stateRef.current,vocabulary},{mode:target.assessmentMode,dueOnly:false});
          if(target.cards.some(ref=>!cards.some(card=>card.entryId===ref.entryId&&card.senseId===ref.senseId)))throw new Error('Some selected review words are unavailable. Retry loading them.');
        }
      }
    } else {
      const reviewId=target?.attemptId||plan.attemptId;
      if(plan.kind.endsWith('review')){
        if(!reviewId||!stateRef.current.examAttempts.some(attempt=>attempt.id===reviewId&&attempt.skill===skill))throw new Error('The selected attempt is unavailable. Retry loading your review.');
        target={type:'exam-review',skill,attemptId:reviewId};plan.attemptId=reviewId;
      } else {
        let sectionId=target?.sectionId||plan.sectionId;
        if(!sectionId){
          const catalog=await loadExamCatalog(skill,undefined,{force:Boolean(options.force)});
          const available=catalog.sections.filter(section=>section.skill===skill&&section.status==='ready').slice().sort((a,b)=>String(a.id).localeCompare(String(b.id)));
          const serial=Number(String(plan.dateKey||dateKey(new Date())).replaceAll('-',''))+(plan.rotationIndex||0);
          const tried=new Set((stateRef.current.examAttempts||[]).filter(attempt=>attempt.skill===skill&&attempt.status==='completed').flatMap(attempt=>attempt.sectionIds));
          const fresh=available.filter(section=>!tried.has(section.id));const choices=fresh.length?fresh:available;
          sectionId=choices[serial%choices.length]?.id;
        }
        if(!sectionId)throw new Error('No practice section is available. Retry loading the bank.');
        const scoped=await loadExamSections([sectionId],{force:Boolean(options.force)});
        const section=scoped.sections.find(row=>row.id===sectionId&&row.skill===skill&&row.status==='ready');
        if(!section||!sectionQuestionsComplete(section,scoped.questions))throw new Error('The selected section is incomplete. Retry loading it.');
        if(plan.kind==='listening-intensive'){
          const sentenceId=target?.sentenceId||plan.sentenceId;
          if(!sentenceId||!section.sentences.some(sentence=>sentence.id===sentenceId))throw new Error('The selected listening sentence is unavailable. Retry loading it.');
          target={type:'intensive',skill:'listening',sectionId,sentenceId,...(isListeningCheckPlan(plan)?{reviewMode:'listening-check'}:{})};plan.sentenceId=sentenceId;
        } else {
          const questions=scoped.questions.filter(question=>question.sectionId===sectionId).slice().sort((a,b)=>a.number-b.number);
          const preserveScope=Boolean(plan.startedAt||plan.linkedSessionId||(stateRef.current.examAttempts||[]).some(attempt=>attempt.planId===planId));
          const questionIds=preserveScope&&target?.questionIds?.length?target.questionIds:questions.map(question=>question.id);
          if(questionIds.some(id=>!questions.some(question=>question.id===id)))throw new Error('The selected questions are unavailable. Retry loading this task.');
          target={type:'section',skill,sectionId,mode:'practice',questionIds,...(!preserveScope?{questionScope:'full-section'}:target?.questionScope?{questionScope:target.questionScope}:{})};
          plan.quantity=sectionQuestionCount(section,questions.filter(question=>questionIds.includes(question.id)));
        }
        plan.sectionId=sectionId;
      }
    }
    if(!alive.current||owner!==accountId()||epoch!==loadEpoch.current)return false;
    const saved=await mutatePlans(async draft=>{
      const current=draft.plans.find(row=>row.id===planId);
      if(!current||JSON.stringify(current)!==initial)throw new Error('This task changed while loading. Retry to open the current task.');
      if(dynamicReviewCapacity!==undefined){
        const now = new Date();
        const reserved=new Set(draft.plans.filter(row=>row.id!==planId && ['pending','in_progress'].includes(row.status) && row.target?.type==='vocabulary' && row.target.binding!=='dynamic' && row.target.assessmentMode===target.assessmentMode).flatMap(row=>(row.target.cards||[]).map(ref=>JSON.stringify([ref.entryId,ref.senseId]))));
        const { selectScheduledVocabularyReview } = await import('./fieldbookVocabulary');
        const cards=selectScheduledVocabularyReview(draft,target,now,dynamicReviewCapacity,current.origin==='manual'?new Set():reserved).map(({entryId,senseId})=>({entryId,senseId}));
        noLongerDue=cards.length===0;
        if(noLongerDue && Date.parse(target.reviewAvailableAt) > now.getTime()){
          const available = new Date(target.reviewAvailableAt).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
          throw new Error(`This review is expected from ${available}. It remains on your plan.`);
        }
        if(noLongerDue&&current.origin==='manual')throw new Error('No questions match this task right now. The task remains scheduled. Try its date or change its range.');
        target={...target,binding:noLongerDue?'dynamic':'frozen',cards};
        if(!noLongerDue && !isVocabularySessionSelection({kind:'planned-review',planId,cards}))throw new Error('The planned review target is invalid. Return to Planning and retry.');
      }
      Object.assign(current,{target,questionId:plan.questionId,sectionId:plan.sectionId,sentenceId:plan.sentenceId,attemptId:plan.attemptId,...(target.type==='section'?{quantity:plan.quantity}:{}),...(plan.speakingGroups ? {speakingGroups:plan.speakingGroups} : {})});
      if (noLongerDue) { current.status='skipped'; current.skipReason='no-longer-due'; current.updatedAt=new Date().toISOString(); if(draft.activePlanId===planId)draft.activePlanId=null; }
      else domainStartPlan(draft,planId);
      if(skill!=='vocabulary')draft.settings.activeSkill=skill;
    },options);
    if(!saved)return false;
    if(noLongerDue)return true;
    setActiveDeskMode(inferredDeskMode(plan));
    if(skill==='vocabulary'){
      const params=new URLSearchParams({planId,returnTo:sourceUrl,mode:target.assessmentMode,dueOnly:'false',batchSize:String(target.cards.length),batchCards:JSON.stringify(target.cards)});
      if(target.mode==='learning-batch'){
        params.set('batch',String(target.batchIndex));params.set('batchSize',String(target.batchSize));
        openVocabularyTask(`/vocabulary/wordbooks/${encodeURIComponent(target.bookId)}/groups/${encodeURIComponent(target.unitId)}/learn?${params}`);
      } else openVocabularyTask(`/vocabulary/review?${params}`);
    } else if(skill==='reading'||skill==='listening'){
      const path=receptivePlanPath({...plan,target},skill);const params=new URLSearchParams({planId});if(target.questionIds)params.set('questions',JSON.stringify(target.questionIds));openExamTask(`${path}${path.includes('?')?'&':'?'}${params}`);
    } else if(plan.kind==='review')navigate('/review');
    else if(skill==='speaking') {startSpeakingPractice(plan.questionId,target.part,plan.storyId); const nextPrompt = target.prompts?.find(prompt => !(plan.completedPromptKeys || []).includes(prompt.promptKey)) || target.prompts?.[0]; setQuestionIndex(Math.max(0, target.prompts?.indexOf(nextPrompt) || 0)); if (setSpeakingDraft(plan.questionId,{...nextPrompt,practiceMode:target.mode,targetErrorIds:plan.targetErrorIds||[]})) scheduleDraftPersist();}
    else {
      const existing = normalizeDraft(stateRef.current.drafts[plan.questionId]);
      if (setWritingDraft(plan.questionId, existing.text, { practiceMode: target.mode, targetErrorIds: plan.targetErrorIds || [] })) {
        scheduleDraftPersist();
      }
      chooseQuestion(plan.questionId, { planned: true });
    }
    return true;
  },[legacyStartPlan,ensureAccountModule,ensureQuestionBank,loadVocabularyCatalog,mutatePlans,navigate,startSpeakingPractice,chooseQuestion,setSpeakingDraft,setWritingDraft,scheduleDraftPersist]);

  const saveAttempt = useCallback(
    async (exportForReview: boolean, saveFields: { focus: string; next: string; errors: string }, options?) => {
      const currentPending = pendingAttemptRef.current;
      if (!currentPending || completingAttempt.current) return;
      const completionOwner = accountId();
      const completionEpoch = loadEpoch.current;
      if (currentPending.owner && currentPending.owner !== completionOwner) return false;
      completingAttempt.current = true;
      try { await Promise.all([ensureAccountModule('productive'), ensureAccountModule('vocabulary')]); } catch {
        completingAttempt.current = false; saveFeedback(options)('Could not load your study data. Your response is still here.'); return false;
      }
      if (!alive.current || completionOwner !== accountId() || loadEpoch.current !== completionEpoch) { completingAttempt.current = false; return false; }
      if (draftTimer.current) { window.clearTimeout(draftTimer.current); draftTimer.current = null; }
      const draft = cloneScope(stateRef.current, ['drafts', 'sessions', 'errors', 'plans', 'activePlanId', 'settings', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyActivities']);
      const speaking = currentPending.skill === 'speaking';
      const completionDrafts = structuredClone(draft.drafts);
      const question = currentPending.question;
      // A retry after a lost response must send the identical payload, so the
      // same batch is replayed instead of being treated as new work.
      if (attemptSubmittedAt.current?.id !== currentPending.id) attemptSubmittedAt.current = { id: currentPending.id, at: new Date().toISOString() };
      const submittedAt = attemptSubmittedAt.current.at;
      const attempt = createAttempt(
        draft,
        {
          questionId: question.id,
          name: question.name || question.title,
          type: speaking ? String(currentPending.part) : question.type,
          essay: currentPending.essay,
          sections: speaking ? undefined : currentPending.sections,
          focus: saveFields.focus,
          next: saveFields.next,
          parentSessionId: currentPending.parentSessionId,
          planId: currentPending.planId,
          skill: speaking ? 'speaking' : 'writing',
          part: speaking ? currentPending.part : '',
          notes: speaking ? currentPending.notes : '',
          audioId: speaking ? currentPending.audioId || null : null,
          ...(speaking && currentPending.audioAssessed ? { audioAssessed: true } : {}),
          ...(speaking && currentPending.promptKey ? { promptKey: currentPending.promptKey, promptText: currentPending.promptText, promptIndex: currentPending.promptIndex } : {}),
          practiceMode: currentPending.practiceMode || currentDeskMode(),
          targetErrorIds: currentPending.targetErrorIds || [],
        },
        { id: () => currentPending.id, now: () => submittedAt },
      );
      saveFields.errors
        .split(/[;；]/)
        .map((value) => value.trim())
        .filter(Boolean)
        .forEach((value, index) => {
          const match = value.match(/^([A-Z]+(?:-[A-Z]+)?)[：:]?\s*(.*)$/);
          draft.errors.push({
            id: `${attempt.id}-manual-error-${index}`,
            date: attempt.date,
            code: match ? match[1] : 'REVIEW',
            text: match && match[2] ? match[2] : value,
            next: attempt.next,
            sourceSessionId: attempt.id,
            reviewCount: 0,
            lastReviewedAt: null,
            nextReviewAt: attempt.date,
            resolved: false,
          });
        });
      let matchedPlan = currentPending.planId ? completePlanIfMatched(draft, currentPending.planId, attempt) : null;
      if (!speaking && currentPending.reviewErrorId) reviewError(draft, currentPending.reviewErrorId);
      // Reviewing the exact mistakes a bound task targets finishes that task, even from a rewrite.
      const finishReviewTasks = (target) => (target.plans || []).filter(plan => plan.kind === 'review' && plan.status === 'in_progress' && plan.target?.type === 'error-review' && errorReviewSatisfied(target, plan))
        .forEach(plan => completePlan(target, plan.id, { completedAt: submittedAt }));
      if (!speaking) finishReviewTasks(draft);
      if (speaking) {
        if (currentPending.promptKey) draft.drafts[question.id] = updateSpeakingResponse(draft.drafts[question.id], { ...currentPending, transcript: '', notes: '', parentSessionId: null });
        else draft.drafts[question.id] = normalizeDraft({ ...normalizeDraft(draft.drafts[question.id]), transcript: '', notes: '', parentSessionId: null });
      }
      else {
        const current = normalizeDraft(draft.drafts[question.id]);
        draft.drafts[question.id] = { ...current, text: '', parentSessionId: null,
          sections: currentPending.keepPracticeNotes ? current.sections : undefined };
      }
      let committed = draft;
      let liveBaseline = completionDrafts;
      let firstCommit = true;
      let conflictRetried = false;
      const saveCollections = ['drafts', 'sessions', 'errors', 'plans', 'profile', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyActivities'];
      while (true) {
        let attemptFeedback = '';
        let attemptErrorDetail: remoteModule.SaveErrorDetail | null = null;
        const saved = await queueSave(committed, !firstCommit, true, { ...options, submittedDraftId: question.id, collections: saveCollections, onError: message => { attemptFeedback = message; }, onErrorDetail: detail => { attemptErrorDetail = detail; } });
        firstCommit = false;
        if (!alive.current || accountId() !== completionOwner || loadEpoch.current !== completionEpoch) { completingAttempt.current = false; return false; }
        if (!saved) {
          // The schedule changed elsewhere. Re-read it, re-apply this submission's task completion and retry once.
          const isConflict = attemptErrorDetail?.code === 'PLANNING_CONFLICT'
            || attemptErrorDetail?.code === 'SETTINGS_CONFLICT'
            || /changed on another device|baseline conflict|refresh.*preview/i.test(attemptFeedback);
          if (!conflictRetried && isConflict) {
            conflictRetried = true;
            try {
              await refreshPlanningState();
              if (!alive.current || accountId() !== completionOwner || loadEpoch.current !== completionEpoch) { completingAttempt.current = false; return false; }
              const latest = stateRef.current;
              const rebuilt = { ...committed, plans: structuredClone(latest.plans), activePlanId: latest.activePlanId, settings: structuredClone(latest.settings) };
              matchedPlan = currentPending.planId ? completePlanIfMatched(rebuilt, currentPending.planId, attempt) : null;
              if (!speaking) finishReviewTasks(rebuilt);
              committed = rebuilt;
              continue;
            } catch { /* Report the original failure below. */ }
          }
          completingAttempt.current = false;
          if (options?.onError) options.onError(attemptFeedback || 'Could not save to your account. Try again.');
          else { setSaveFailureMessage(attemptFeedback || 'Could not save to your account. Try again.'); setSaveFailed(true); }
          return false;
        }
        const liveDrafts = structuredClone(stateRef.current.drafts);
        const mergedDrafts = structuredClone(committed.drafts);
        // Rebase only edits made during this RPC. Unchanged response fields retain
        // the acknowledged completion (including the cleared submitted response).
        new Set([...Object.keys(liveBaseline), ...Object.keys(liveDrafts)]).forEach(id => {
          if (JSON.stringify(liveDrafts[id]) === JSON.stringify(liveBaseline[id])) return;
          if (!Object.prototype.hasOwnProperty.call(liveDrafts, id)) { delete mergedDrafts[id]; return; }
          const before = normalizeDraft(liveBaseline[id]); const live = normalizeDraft(liveDrafts[id]);
          const merged = normalizeDraft(mergedDrafts[id]);
          new Set([...Object.keys(before), ...Object.keys(live)]).forEach(field => {
            if (field === 'responses' || JSON.stringify(before[field]) === JSON.stringify(live[field])) return;
            if (Object.prototype.hasOwnProperty.call(live, field)) merged[field] = live[field]; else delete merged[field];
          });
          if (before.responses || live.responses) {
            const responses = { ...merged.responses };
            new Set([...Object.keys(before.responses || {}), ...Object.keys(live.responses || {})]).forEach(key => {
              if (JSON.stringify(before.responses?.[key]) === JSON.stringify(live.responses?.[key])) return;
              if (Object.prototype.hasOwnProperty.call(live.responses || {}, key)) responses[key] = live.responses[key]; else delete responses[key];
            });
            merged.responses = responses;
          }
          mergedDrafts[id] = normalizeDraft(merged);
        });
        if (JSON.stringify(mergedDrafts) === JSON.stringify(committed.drafts)) break;
        committed = { ...committed, drafts: mergedDrafts };
        liveBaseline = liveDrafts;
      }
      completingAttempt.current = false;
      stateRef.current = committed;
      setState(committed);
      if (speaking && currentPending.audioId) void deletePendingAudio(completionOwner, question.id, currentPending.part, currentPending.promptKey);
      attemptSubmittedAt.current = null;
      setPendingAttempt(null);
      closeModal();
      if (exportForReview) {
        if (speaking) {
          downloadFile(
            `ielts-speaking-assessment-request-${attempt.id}.md`,
            buildSpeakingAssessmentRequest(attempt, question, {
              audioAssessed: Boolean(currentPending.audioAssessed || attempt.audioAssessed),
            }),
            'text/markdown',
          );
        } else {
          downloadFile(
            `ielts-assessment-request-${question.id}-${dateKey(new Date())}.md`,
            buildAssessmentRequest(attempt, question),
            'text/markdown',
          );
        }
      }

      const activePlan = matchedPlan && currentPending.planId
        ? committed.plans.find((item) => item.id === currentPending.planId)
        : null;
      if (speaking && currentPending.promptKey) {
        const target = normalizeDraft(committed.drafts[question.id]).targetPrompt;
        const sameGroup = activePlan?.status === 'in_progress' && String(activePlan.target?.part) === String(currentPending.part) && String(activePlan.target?.questionId) === String(question.id);
        const prompts = sameGroup ? activePlan.target.prompts : target?.promptKey ? [target] : speakingPrompts(question, currentPending.part);
        const completed = sameGroup ? new Set(activePlan.completedPromptKeys || []) : new Set(committed.sessions.filter(session => session.skill === 'speaking' && String(session.questionId) === String(question.id) && String(session.part) === String(currentPending.part) && (session.planId || null) === (currentPending.planId || null)).map(session => session.promptKey));
        const next = prompts.findIndex(prompt => !completed.has(prompt.promptKey));
        if (next >= 0 && (!activePlan || sameGroup)) { setQuestionIndex(next); setDraftRevision(value => value + 1); toast('Response saved. Next question.'); return true; }
      }
      if (activePlan && activePlan.kind === 'writing-mock' && activePlan.status === 'in_progress' && activePlan.stage === 'task2') {
        setActiveDeskMode('timed');
        const next = activePlan.target?.questionId ? committed.questions.find(question=>String(question.id)===activePlan.target.questionId) :
          selectWritingQuestion(committed, '2', committed.questions) ||
          committed.questions.find((item) => item.type === '2') ||
          committed.questions[0];
        chooseQuestion(next.id, { planned: true });
        toast('Task 1 is saved. Task 2 is next, 40 minutes.');
        return;
      }
      if (activePlan && activePlan.kind === 'speaking-mock' && activePlan.status === 'in_progress') {
        setActiveDeskMode('timed');
        const part = activePlan.stage === 'p1' ? '1' : activePlan.stage === 'p2' ? '2' : '3';
        const topicId = activePlan.questionId || question.id;
        startSpeakingPractice(topicId, part);
        toast(
          part === '2'
            ? 'Part 1 is saved. Part 2 is next.'
            : 'Part 2 is saved. Part 3 is next.',
        );
        return;
      }

      const completedPlanParam = matchedPlan && activePlan?.status === 'completed'
        ? `&completedPlan=${encodeURIComponent(activePlan.id)}`
        : '';
      navigate(`/review?skill=${speaking ? 'speaking' : 'writing'}${completedPlanParam}`);
      toast(
        exportForReview
          ? speaking
            ? 'Speaking practice saved. Feedback request exported. Import the marked file when it is ready.'
            : 'Writing practice saved. Feedback request exported. Import the marked file when it is ready.'
          : speaking
            ? 'Saved.'
            : 'Essay saved.',
      );
      setChecklistToastNeeded(false);
      return true;
    },
    [
      chooseQuestion,
      closeModal,
      navigate,
      ensureAccountModule,
      persistNow,
      selectedQuestion,
      startSpeakingPractice,
      toast,
    ],
  );

  const importFeedback = useCallback(async (text, filename) => {
    const owner = accountId();
    const epoch = loadEpoch.current;
    try { await ensureCompleteAccount(); }
    catch (cause) { if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return { saved: false }; throw cause; }
    if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return { saved: false };
    const { importAssessmentText } = await import('../domain/assessment');
    if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return { saved: false };
    const draft = cloneScope(stateRef.current, ['sessions', 'assessments', 'errors', 'plans', 'activePlanId', 'settings', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities']);
    const result = importAssessmentText(draft, text, filename);
    if (result.invalid) return { ...result, saved: false };
    let error = '';
    const saved = await persistNow(draft, { collections: ['sessions', 'assessments', 'errors', 'plans', 'profile', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews', 'vocabularyActivities'], onError: message => { error = message; } });
    return { ...result, saved, error };
  }, [persistNow, ensureCompleteAccount]);

  const toggleFavorite = useCallback((id, skill) => {
    const owner = accountId();
    const epoch = loadEpoch.current;
    if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return Promise.resolve(false);
    return persist((draft) => {
      const favorites = draft.settings.favoriteQuestions || [];
      const key = `${skill}:${id}`;
      draft.settings.favoriteQuestions = favorites.includes(key) ? favorites.filter((value) => value !== key) : [...favorites, key];
    }, { collections: ['profile'] });
  }, [persist]);

  const startingTargetedPractice = useRef(false);
  const startTargetedPractice = useCallback((session, errorId = null) => {
    if (!session || startingTargetedPractice.current) return Promise.resolve(false);
    const owner = accountId();
    const epoch = loadEpoch.current;
    const path = session.skill === 'speaking' ? '/speak' : '/write';
    const begin = async () => {
    if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current || startingTargetedPractice.current) return false;
    startingTargetedPractice.current = true;
    try {
    const speaking = session.skill === 'speaking';
    const id = String(session.questionId);
    try { await ensureQuestionBank(speaking ? 'speaking' : 'writing'); }
    catch { toast('Could not load the source question. Try again.'); return false; }
    if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
    const source = (speaking ? stateRef.current.speakingTopics : stateRef.current.questions).find(item => String(item.id) === id);
    if (!source) { toast('The source question is unavailable. Your draft has been kept.'); return false; }
    const targetErrorIds = errorId ? [errorId] : stateRef.current.errors.filter((error) => error.sourceSessionId === session.id && !error.resolved).map((error) => error.id);
    const practiceMode = ['overview', 'outline', 'compare', 'body', 'timed', 'speak-blind', 'speak-notes', 'speak-full', 'speaking'].includes(session.practiceMode) ? session.practiceMode : 'full';
    const targetedPrompt = speaking && session.promptKey ? { promptKey: session.promptKey, promptText: session.promptText || '', promptIndex: session.promptIndex || 0, part: String(session.part || source.part || '2') } : null;
    const nextDraft = normalizeDraft({ text: speaking ? '' : session.essay, transcript: speaking ? session.essay : '', notes: session.notes || '', sections: speaking ? undefined : attemptSections(practiceMode, session.essay, session.sections), parentSessionId: session.id, targetErrorIds, practiceMode, ...targetedPrompt });
    const existing = speaking && targetedPrompt ? speakingResponseDraft(stateRef.current.drafts[id], targetedPrompt.promptKey) : normalizeDraft(stateRef.current.drafts[id]);
    const content = value => JSON.stringify([value.text, value.transcript, value.notes, value.sections || null]);
    const hasWork = Boolean(existing.text.trim() || existing.transcript.trim() || existing.notes.trim() || Object.values(existing.sections || {}).some(value => String(value).trim()));
    if (hasWork && content(existing) !== content(nextDraft) && !await confirmReplacement({ title: 'Replace existing draft?', description: 'Replace the existing response for this question with this attempt?', confirmLabel: 'Replace draft', destructive: true })) return false;
    if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
    const live = speaking && targetedPrompt ? speakingResponseDraft(stateRef.current.drafts[id], targetedPrompt.promptKey) : normalizeDraft(stateRef.current.drafts[id]);
    if (content(live) !== content(existing)) { toast('The draft changed while confirmation was open. Try again.'); return false; }
    const draft = cloneScope(stateRef.current, ['drafts', 'settings', 'activePlanId']);
    draft.activePlanId = null;
    draft.drafts[id] = speaking ? normalizeDraft({ ...updateSpeakingResponse(draft.drafts[id], nextDraft), ...(targetedPrompt ? { targetPrompt: targetedPrompt } : { targetPrompt: undefined }) }) : nextDraft;
    draft.settings.activeSkill = speaking ? 'speaking' : 'writing';
    const saved = await persistNow(draft);
    if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
    if (!saved) { toast('Could not save the new draft. Your copy is still here. Retry before continuing.'); return false; }
    setActiveDeskMode(practiceMode);
    setDraftRevision(value => value + 1);
    if (speaking) { setSelectedTopicId(id); setDeskPart(String(session.part || source.part || '2')); setQuestionIndex(0); }
    else setSelectedQuestionId(id);
    closeModal();
    navigate(path);
    return true;
    } finally { startingTargetedPractice.current = false; }
    };
    let operation = Promise.resolve(false);
    navigateWithPracticeGuard(path, () => {
      operation = begin().catch(() => {
        if (alive.current && owner === accountId() && epoch === loadEpoch.current) toast('Could not open this attempt. Try again.');
        return false;
      });
    });
    return operation;
  }, [persistNow, navigate, ensureQuestionBank, toast, closeModal, confirmReplacement]);

  const resolveDraftRecovery = useCallback(async (resolution: boolean | Record<string, 'local' | 'cloud'>) => {
    if (!recoveryDrafts) return false;
    const owner = accountId();
    const epoch = loadEpoch.current;
    const currentEntries = Object.entries(recoveryDrafts);
    if (!currentEntries.length) return true;

    const toLocalSnapshot: Record<string, any> = {};
    const toCloudSnapshot: Record<string, any> = {};
    const nextDrafts = { ...stateRef.current.drafts };
    const unresolvedRemaining: Record<string, any> = {};
    let hasLocal = false;
    let hasCloud = false;

    const choiceFor = (key: string): 'local' | 'cloud' | undefined => {
      if (typeof resolution === 'boolean') return resolution ? 'local' : 'cloud';
      return resolution?.[key];
    };

    for (const [id, rawLocal] of currentEntries) {
      const localDraft = normalizeDraft(rawLocal);
      const localResponses = localDraft.responses && typeof localDraft.responses === 'object' ? localDraft.responses : null;
      const responseKeys = localResponses ? Object.keys(localResponses) : [];
      const wholeChoice = choiceFor(id);

      if (responseKeys.length > 0) {
        const cloudDraft = normalizeDraft(nextDrafts[id]);
        const mergedResponses = { ...(cloudDraft.responses || {}) };
        const unresolvedResponses: Record<string, any> = {};
        let idHasLocal = wholeChoice === 'local';
        let idHasCloud = wholeChoice === 'cloud';

        const hasContent = (d: ReturnType<typeof normalizeDraft>) =>
          Boolean(
            d.text?.trim() ||
              d.transcript?.trim() ||
              d.notes?.trim() ||
              Object.values(d.sections || {}).some((v) => String(v || '').trim()),
          );

        for (const pk of responseKeys) {
          const explicitPkChoice =
            typeof resolution === 'object' && resolution !== null ? resolution[`${id}::${pk}`] : undefined;
          const pkChoice = explicitPkChoice ?? (wholeChoice === 'local' ? 'local' : wholeChoice === 'cloud' ? 'cloud' : undefined);
          if (pkChoice === 'local') {
            mergedResponses[pk] = structuredClone(localResponses![pk]);
            idHasLocal = true;
            hasLocal = true;
          } else if (pkChoice === 'cloud') {
            idHasCloud = true;
            hasCloud = true;
          } else {
            const localResp = normalizeDraft(localResponses![pk]);
            const cloudResp = normalizeDraft(cloudDraft.responses?.[pk]);
            if (JSON.stringify(localResp) === JSON.stringify(cloudResp) || (!hasContent(localResp) && !hasContent(cloudResp))) {
              idHasCloud = true;
              hasCloud = true;
            } else {
              unresolvedResponses[pk] = localResponses![pk];
            }
          }
        }

        if (wholeChoice === 'local') {
          nextDrafts[id] = normalizeDraft({ ...localDraft, responses: mergedResponses });
          hasLocal = true;
        } else if (idHasLocal) {
          nextDrafts[id] = normalizeDraft({ ...cloudDraft, responses: mergedResponses });
        } else if (wholeChoice === 'cloud') {
          hasCloud = true;
        }

        if (Object.keys(unresolvedResponses).length === 0) {
          if (idHasLocal) toLocalSnapshot[id] = rawLocal;
          else if (idHasCloud) toCloudSnapshot[id] = rawLocal;
        } else {
          unresolvedRemaining[id] = normalizeDraft({ ...localDraft, responses: unresolvedResponses });
        }
      } else if (wholeChoice === 'local') {
        nextDrafts[id] = structuredClone(rawLocal);
        toLocalSnapshot[id] = rawLocal;
        hasLocal = true;
      } else if (wholeChoice === 'cloud') {
        toCloudSnapshot[id] = rawLocal;
        hasCloud = true;
      } else {
        unresolvedRemaining[id] = rawLocal;
      }
    }

    if (!hasLocal) {
      if (hasCloud && Object.keys(toCloudSnapshot).length > 0) {
        discardDraftRecovery(owner, [toCloudSnapshot], recoveryOfferVersions.current);
      }
      const remaining = readDraftRecovery(owner);
      recoveryOfferVersions.current = remaining?.versions;
      const newer = remaining ? differentDrafts(remaining.drafts, stateRef.current.drafts) : {};
      const combined = { ...newer, ...unresolvedRemaining };
      setRecoveryDrafts(Object.keys(combined).length ? combined : null);
      return true;
    }

    // Apply 'local' restorations to React state + draftRevision synchronously before confirming save.
    const nextState = cloneScope(stateRef.current, ['drafts']);
    nextState.drafts = nextDrafts;
    stateRef.current = nextState;
    setState(nextState);
    setDraftRevision(value => value + 1);

    const saved = await persistNow(nextState, { collections: ['drafts'] });
    if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
    if (!saved) {
      return false;
    }

    const snapshots: Record<string, any>[] = [];
    if (hasCloud && Object.keys(toCloudSnapshot).length > 0) {
      snapshots.push(toCloudSnapshot);
    }
    if (Object.keys(toLocalSnapshot).length > 0) {
      const resolvedSnapshot = Object.fromEntries(
        Object.keys(toLocalSnapshot).map(id => [id, nextDrafts[id]]),
      );
      snapshots.push(toLocalSnapshot, resolvedSnapshot);
    }
    if (snapshots.length > 0) {
      const postSaveVersions = readDraftRecovery(owner)?.versions;
      discardDraftRecovery(owner, snapshots, postSaveVersions);
    }
    const remaining = readDraftRecovery(owner);
    recoveryOfferVersions.current = remaining?.versions;
    const newer = remaining ? differentDrafts(remaining.drafts, stateRef.current.drafts) : {};
    const combined = { ...newer, ...unresolvedRemaining };
    setRecoveryDrafts(Object.keys(combined).length ? combined : null);
    return true;
  }, [recoveryDrafts, persistNow]);

  const openFeedbackImport = useCallback(() => openModal('assessment'), [openModal]);
  const retryLoad = useCallback(() => setLoadGeneration((value) => value + 1), []);
  const getStudySettingsError = useCallback(() => studySettingsErrorRef.current, []);
  const getStudySettingsErrorCode = useCallback(() => studySettingsErrorCodeRef.current, []);
  const getPlanningErrorCode = useCallback(() => planningErrorCodeRef.current, []);
  const retryPendingSave = useCallback(() => {
    if (draftTimer.current) {
      window.clearTimeout(draftTimer.current);
      draftTimer.current = null;
    }
    return persistNow();
  }, [persistNow]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOffline = () => {
      setOnline(false);
    };
    const handleOnline = () => {
      const nextOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      setOnline(nextOnline);
      if (!nextOnline || !bootedRef.current || reconnectFlushRef.current) return;
      const owner = accountId();
      const hasPending =
        saveFailedRef.current ||
        saveStatusRef.current === 'failed' ||
        pendingAutomaticSave.current !== null ||
        draftTimer.current !== null ||
        Object.values(draftStatusesRef.current).some(
          (tracked: any) =>
            tracked &&
            (!tracked.key || tracked.key.startsWith(`[${JSON.stringify(owner)},`)) &&
            (tracked.status === 'unsaved' || tracked.status === 'pending' || tracked.status === 'failed'),
        );
      if (!hasPending) return;
      reconnectFlushRef.current = true;
      void retryPendingSave().finally(() => {
        reconnectFlushRef.current = false;
      });
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [retryPendingSave]);
  const draftSaveStatus = useCallback((id: string, promptKey?: string) => {
    const current = promptKey ? speakingResponseDraft(state.drafts[id], promptKey) : normalizeDraft(state.drafts[id]);
    const baseline = promptKey ? speakingResponseDraft(lastSaved.current?.drafts?.[id], promptKey) : normalizeDraft(lastSaved.current?.drafts?.[id]);
    const scoped = draftStatuses[JSON.stringify([accountId(), id, promptKey || ''])];
    if (scoped?.stamp === JSON.stringify(current) && scoped.status !== 'saved') return scoped.status;
    return JSON.stringify(current) === JSON.stringify(baseline) ? 'saved' : 'unsaved';
  }, [state.drafts, draftStatuses]);
  const writingDraft = useCallback((id: string) => draftText(state.drafts[id], 'writing'), [state.drafts]);
  const speakingDraft = useCallback((id: string, promptKey?: string) => speakingResponseDraft(state.drafts[id], promptKey), [state.drafts]);
  const ensurePlansForSkill = useCallback(() => {
    const current = stateRef.current;
    const statuses = getCollectionStatuses();
    if (statuses && Object.values(ACCOUNT_MODULES).flat().some(key => statuses[key] !== 'ready')) return current.plans.filter(plan => planMatchesSkill(plan, activeSkill));
    if (['writing', 'speaking'].includes(activeSkill) && bankStatus[activeSkill] !== 'ready') return current.plans.filter(plan => planMatchesSkill(plan, activeSkill));
    const owner = accountId();
    const epoch = loadEpoch.current;
    void import('../lib/planTemplates').then(({ ensurePlans }) => {
      if (!alive.current || accountId() !== owner || loadEpoch.current !== epoch) return;
      const draft = cloneScope(stateRef.current, ['plans']);
      let changed = false;
      ensurePlans(draft, activeSkill, () => {
        changed = true;
      });
      if (changed) persistNow(draft);
    });
    return current.plans.filter(plan => planMatchesSkill(plan, activeSkill));
  }, [activeSkill, bankStatus, persistNow]);
  const completeReviewAction = useCallback((draft, details) => completeReview(draft, details), []);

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
      setSkill,
      setSpeakingDraft,
      setWritingDraft,
      speakingDraft,
      standaloneWriting,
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

  return { coreValue, toastValue, modalValue, draftStatusValue, syncStatusValue, combinedValue, confirmationDialog };
}

export function FieldbookProvider({ children }: { children: ReactNode }) {
  const { coreValue, toastValue, modalValue, draftStatusValue, syncStatusValue, combinedValue, confirmationDialog } = useFieldbookValue();
  return (
    <FieldbookCoreContext.Provider value={coreValue}>
      <ToastContext.Provider value={toastValue}>
        <ModalContext.Provider value={modalValue}>
          <DraftStatusContext.Provider value={draftStatusValue}>
            <SyncStatusContext.Provider value={syncStatusValue}>
              <FieldbookContext.Provider value={combinedValue}>
                {children}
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
  if (core) return core;
  const fallback = useContext(FieldbookContext);
  if (!fallback) throw new Error('useFieldbookCore requires FieldbookProvider');
  return fallback;
}

export function useFieldbook() {
  const ctx = useContext(FieldbookContext);
  if (!ctx) throw new Error('useFieldbook requires FieldbookProvider');
  return ctx;
}
