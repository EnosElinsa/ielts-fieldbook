import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { questionSlotCount } from '../domain/exam/questionSlots';
import type { ExamAttempt } from '../domain/exam/types';
import { dayBudget, normalizePlanning } from '../domain/planningPreferences';
import type { StudyPlan } from '../domain/plans';
import { speakingResponseDraft } from '../domain/speaking';
import { STATE_VERSION, normalizeDraft, type Draft, type StudySettings, type StudyState } from '../domain/state';
import { makeId } from '../domain/utils';
import { vocabularySourceKey } from '../domain/vocabulary/sources';
import type { VocabularySource, VocabularyStore } from '../domain/vocabulary/types';
import { cloneCollections } from '../lib/cloneCollections';
import { timeOperation } from '../lib/performanceTelemetry';
import { captureReceptiveCompletion, completeReceptivePlanIfMatched } from '../lib/receptivePlans';
import { getCollectionStatuses, loadState, saveState } from '../storage';
import type { AccountCollection } from '../storage/accountModules';
import { ACCOUNT_MODULES } from '../storage/accountModules';
import {
  captureDraftRecovery,
  discardDraftRecovery,
  readDraftRecovery,
  writeDraftRecovery,
  writeDraftRecoveryEntry,
  type DraftRecoveryVersions,
} from '../storage/recovery';
import * as remoteModule from '../storage/remote';
import { accountId } from '../storage/remote';
import type { DraftScopeEntry } from './DraftStatusContext';

export type SaveErrorCode = remoteModule.SaveErrorCode;
export type SaveErrorDetail = remoteModule.SaveErrorDetail;

export type SaveQueueOptions = {
  collections?: readonly string[];
  onError?: (message: string) => void;
  onErrorDetail?: (detail: SaveErrorDetail) => void;
  submittedDraftId?: string;
};

export type PersistOptions = {
  silent?: boolean;
  collections?: readonly string[];
  onError?: (message: string) => void;
  onErrorDetail?: (detail: SaveErrorDetail) => void;
};

export type VocabularyListKey = (typeof ACCOUNT_MODULES.vocabulary)[number];
export type VocabularyImportCollectionKey = VocabularyListKey | 'vocabularySessions';
export type VocabularyFieldCollectionKey = 'vocabulary' | 'vocabularyStates' | 'wordbookProgress';

export type CommittedVocabularyImport = {
  owner: string | null;
  key: VocabularyImportCollectionKey;
  before: string | undefined;
  after: Record<string, unknown> & { id: string };
  commitSeq: number;
};

export type CommittedVocabularyField = {
  owner: string | null;
  key: VocabularyFieldCollectionKey;
  id: string;
  seed: Record<string, unknown> & { id: string; bookId?: string; unitId?: string };
  before: Record<string, string | undefined>;
  after: Record<string, unknown>;
  commitSeq: number;
};

export type CommittedVocabularyPreference = {
  owner: string | null;
  before: string;
  after: StudyState['settings']['vocabulary'];
  commitSeq: number;
};

export type CommittedStudySetting = {
  owner: string | null;
  before: Record<string, string | undefined>;
  after: Record<string, unknown>;
  beforeVocabulary?: string;
  removedPlanIds: string[];
  removedPlans: StudyPlan[];
  addedPlans: StudyPlan[];
  beforeActivePlanId: string | null;
  afterActivePlanId: string | null;
  commitSeq?: number;
};

export type CommittedPlanChange = {
  owner: string | null;
  epoch: number;
  before: StudyPlan[];
  after: StudyPlan[];
  beforeActivePlanId: string | null;
  afterActivePlanId: string | null;
  beforeActiveSkill: string;
  afterActiveSkill: string;
  commitSeq: number;
};

export type CommittedExamExpansion = {
  owner: string | null;
  epoch: number;
  before: ExamAttempt | undefined;
  after: ExamAttempt;
  beforeScope: string;
  afterScope: string;
  planId: string;
  sectionId: string;
  beforePlanScope: string;
  quantity: number;
  commitSeq: number;
};

type DraftScopeTracked = {
  id: string;
  promptKey?: string;
  key: string;
  stamp: string;
  generation: number;
};

type AutomaticSaveEntry = {
  opSeq: number;
  snapshot: StudyState;
  clonedKeys: Set<keyof StudyState> | null;
  generation: number;
  collections: AccountCollection[] | undefined;
  scopes: DraftScopeTracked[];
  recoveryVersions: DraftRecoveryVersions | undefined;
  planningRowsAtEnqueue: Map<string, StudyPlan>;
  planningRevisionAtEnqueue: number;
  epoch: number;
  operation: Promise<boolean> | null;
};

const ALL_STUDY_SKILLS = ['writing', 'speaking', 'reading', 'listening'] as const;
const STUDY_STATE_KEYS = new Set<string>([
  'schemaVersion',
  'questions',
  'sessions',
  'examAttempts',
  'intensiveSessions',
  'examAnnotations',
  'drafts',
  'errors',
  'assessments',
  'vocabulary',
  'vocabularyStates',
  'vocabularyEvidence',
  'vocabularyReviews',
  'vocabularyActivities',
  'wordbookProgress',
  'wordbookEnrollments',
  'vocabularyImportBatches',
  'vocabularySessions',
  'vocabularyGroupAttempts',
  'plans',
  'stories',
  'speakingTopics',
  'settings',
  'activePlanId',
  'reviewedAt',
  'planningEvidence',
  'studyActivityDates',
  'lexicon',
]);

function expandCloneKeys(collections: readonly string[]): (keyof StudyState)[] {
  const keys = new Set<keyof StudyState>();
  for (const key of collections) {
    if (key === 'profile') {
      keys.add('settings');
      keys.add('activePlanId');
      keys.add('reviewedAt');
    } else if (STUDY_STATE_KEYS.has(key)) {
      keys.add(key as keyof StudyState);
    }
    if (key === 'examAttempts' || key === 'intensiveSessions') {
      keys.add('plans');
    }
  }
  return [...keys];
}

export function selectedStudySkills(settings: Partial<StudySettings>): string[] {
  if (Array.isArray(settings.skills)) {
    return ALL_STUDY_SKILLS.filter(skill => settings.skills!.includes(skill));
  }
  return settings.skillMix && (ALL_STUDY_SKILLS as readonly string[]).includes(settings.skillMix)
    ? [settings.skillMix]
    : [...ALL_STUDY_SKILLS];
}

export function planningSettingsKey(settings: Partial<StudySettings>): string {
  return JSON.stringify([
    3,
    settings.days,
    dayBudget(settings).daily,
    normalizePlanning(settings.planning, settings.dailyMinutes),
    selectedStudySkills(settings),
    settings.focus,
    settings.speakingFocus,
    settings.vocabulary?.learningBatchSize || 10,
    settings.vocabulary?.mode || 'dictation',
  ]);
}

export function compareStudyPlans(
  a: Pick<StudyPlan, 'id' | 'dateKey'> & { order?: unknown },
  b: Pick<StudyPlan, 'id' | 'dateKey'> & { order?: unknown },
): number {
  return (
    String(a.dateKey).localeCompare(String(b.dateKey)) ||
    (Number(a.order) || 0) - (Number(b.order) || 0) ||
    String(a.id).localeCompare(String(b.id))
  );
}

export function classifyError(error: unknown): SaveErrorDetail {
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
  const message =
    error instanceof Error
      ? error.message
      : String(source.message ?? (typeof error === 'string' ? error : ''));
  if (code === 'SETTINGS_CONFLICT') return { code: 'SETTINGS_CONFLICT', message };
  if (
    code === 'PT409' ||
    code === '40001' ||
    status === 409 ||
    code === 'PLANNING_CONFLICT' ||
    /Planning baseline conflict|changed on another device|baseline conflict/i.test(message)
  ) {
    return { code: 'PLANNING_CONFLICT', message };
  }
  if (
    /Sign in|not loaded|session.*expired|jwt/i.test(message) ||
    ['PGRST301', 'PGRST302', 'PGRST303'].includes(code) ||
    status === 401 ||
    code === '42501' ||
    status === 403
  ) {
    return { code: 'AUTH_EXPIRED', message };
  }
  if (globalThis.navigator?.onLine === false || /\boffline\b/i.test(message)) {
    return { code: 'OFFLINE', message };
  }
  if (code === '57014' || /fetch|network|timeout|connection|abort/i.test(message)) {
    return { code: 'NETWORK', message };
  }
  return { code: 'UNKNOWN', message };
}

function draftScopeValue(
  snapshot: { drafts?: Record<string, Draft | unknown> } | null | undefined,
  id: string,
  promptKey?: string,
): Draft {
  return promptKey
    ? speakingResponseDraft(snapshot?.drafts?.[id], promptKey)
    : normalizeDraft(snapshot?.drafts?.[id]);
}

function examQuestionIds(attempt: Pick<ExamAttempt, 'questionSnapshot' | 'questionIds' | 'questionTypes'> | null | undefined): string[] {
  return attempt?.questionSnapshot?.map(question => question.id) || attempt?.questionIds || Object.keys(attempt?.questionTypes || {});
}

function applyStudyPlans(target: StudyState, change: CommittedStudySetting, staleSettings: boolean) {
  let stalePlans = false;
  change.removedPlans.forEach(before => {
    const index = target.plans.findIndex(
      plan => plan.id === before.id && JSON.stringify(plan) === JSON.stringify(before),
    );
    if (index < 0) return;
    stalePlans = true;
    if (target.activePlanId === before.id && change.beforeActivePlanId === before.id) {
      target.activePlanId = change.afterActivePlanId;
    }
    const replacement = change.addedPlans.find(plan => plan.id === before.id);
    if (replacement) target.plans[index] = structuredClone(replacement);
    else target.plans.splice(index, 1);
  });
  if (staleSettings || stalePlans) {
    change.addedPlans.forEach(plan => {
      if (!target.plans.some(row => row.id === plan.id)) target.plans.push(structuredClone(plan));
    });
  }
  if (staleSettings || stalePlans) target.plans.sort(compareStudyPlans);
  if (change.removedPlanIds.includes(target.activePlanId || '') && !target.plans.some(plan => plan.id === target.activePlanId)) {
    target.activePlanId = null;
  }
}

function applyVocabularyFields(target: StudyState, change: CommittedVocabularyField) {
  const targetRecord = target as unknown as Record<string, Array<Record<string, unknown>>>;
  const rows = targetRecord[change.key] || (targetRecord[change.key] = []);
  let row = rows.find(
    item =>
      item.id === change.id ||
      (change.key === 'wordbookProgress' &&
        item.bookId === change.seed.bookId &&
        item.unitId === change.seed.unitId),
  );
  if (!row) {
    row = structuredClone(change.seed);
    rows.push(row);
  }
  Object.entries(change.after).forEach(([field, value]) => {
    if (change.key === 'vocabulary' && (field === 'senses' || field === 'sources')) {
      const identity = (item: Record<string, unknown>) =>
        field === 'senses' ? String(item.id || '') : vocabularySourceKey(item as VocabularySource);
      const before = JSON.parse(change.before[field] || '[]') as Array<Record<string, unknown>>;
      const prior = new Map(before.map(item => [identity(item), JSON.stringify(item)]));
      const current = (Array.isArray(row![field]) ? row![field] : (row![field] = [])) as Array<Record<string, unknown>>;
      const nextItems = Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
      nextItems.forEach(item => {
        const id = identity(item);
        const index = current.findIndex(existing => identity(existing) === id);
        if (index < 0) current.push(structuredClone(item));
        else if (JSON.stringify(current[index]) === prior.get(id)) current[index] = structuredClone(item);
      });
      // A collected definition may become the primary meaning of a pending word.
      // Preserve a later user reorder, while applying the committed order otherwise.
      if (field === 'senses') {
        const previousOrder = before.map(identity);
        const liveOrder = current.filter(item => prior.has(identity(item))).map(identity);
        if (JSON.stringify(liveOrder) === JSON.stringify(previousOrder)) {
          const order = new Map(nextItems.map((item, index) => [identity(item), index]));
          current.sort((a, b) => (order.get(identity(a)) ?? nextItems.length) - (order.get(identity(b)) ?? nextItems.length));
        }
      }
      return;
    }
    if (JSON.stringify(row![field]) === change.before[field]) {
      row![field] = structuredClone(value);
    }
  });
}

function applyExamExpansion(target: StudyState, change: CommittedExamExpansion) {
  const rows = target.examAttempts || (target.examAttempts = []);
  let attempt = rows.find(row => row.id === change.after.id);
  if (!attempt) {
    attempt = structuredClone(change.after);
    rows.push(attempt);
  }
  if (
    attempt.planId !== change.after.planId ||
    attempt.sourceId !== change.after.sourceId ||
    attempt.skill !== change.after.skill
  ) {
    return;
  }
  if (!['active', 'paused'].includes(attempt.status)) return;
  const scope = JSON.stringify(examQuestionIds(attempt));
  if (scope !== change.beforeScope && scope !== change.afterScope) return;
  // Rebase only expansion fields over older queued snapshots. A later answer,
  // annotation, task edit, or terminal session state keeps its own value.
  for (const field of ['responses', 'evidence', 'keywords', 'errorReasons'] as const) {
    const prior = (change.before?.[field] || {}) as Record<string, unknown>;
    const values = (change.after[field] || {}) as Record<string, unknown>;
    const live = (attempt[field] || (attempt[field] = {})) as Record<string, unknown>;
    for (const id of new Set([...Object.keys(prior), ...Object.keys(values)])) {
      if (JSON.stringify(live[id]) !== JSON.stringify(prior[id])) continue;
      if (Object.hasOwn(values, id)) live[id] = structuredClone(values[id]);
      else delete live[id];
    }
  }
  attempt.questionSnapshot = structuredClone(change.after.questionSnapshot);
  if (change.after.questionIds || attempt.questionIds) attempt.questionIds = examQuestionIds(change.after);
  attempt.questionTypes = structuredClone(change.after.questionTypes);
  attempt.elapsedSeconds = Math.max(Number(attempt.elapsedSeconds) || 0, Number(change.after.elapsedSeconds) || 0);
  const attemptRecord = attempt as unknown as Record<string, unknown>;
  const beforeRecord = (change.before || {}) as unknown as Record<string, unknown>;
  const afterRecord = change.after as unknown as Record<string, unknown>;
  for (const field of ['status', 'hintsEnabled', 'answerRevealed', 'checkedQuestionIds', 'audioPosition', 'updatedAt'] as const) {
    if (JSON.stringify(attemptRecord[field]) === JSON.stringify(beforeRecord[field])) {
      attemptRecord[field] = structuredClone(afterRecord[field]);
    }
  }
  const plan = target.plans?.find(row => row.id === change.planId);
  if (plan?.target?.type !== 'section' || plan.target.sectionId !== change.sectionId || ['completed', 'skipped'].includes(plan.status)) {
    return;
  }
  const plannedScope = JSON.stringify(plan.target.questionIds || []);
  if (plannedScope !== change.beforePlanScope && plannedScope !== change.afterScope) return;
  plan.target = {
    ...plan.target,
    questionIds: (change.after.questionSnapshot || []).map(question => question.id),
    questionScope: 'full-section',
  };
  plan.quantity = change.quantity;
}

export type UseFieldbookPersistenceDeps = {
  state: StudyState;
  setState: Dispatch<SetStateAction<StudyState>>;
  stateRef: MutableRefObject<StudyState>;
  bootedRef: MutableRefObject<boolean>;
  loadEpoch: MutableRefObject<number>;
  alive: MutableRefObject<boolean>;
  completingAttempt: MutableRefObject<boolean>;
  hydratedCollections: MutableRefObject<Set<string>>;
  setPlansRevision: Dispatch<SetStateAction<number>>;
  refreshPlanningStateRef: MutableRefObject<() => Promise<unknown>>;
};

export function useFieldbookPersistence({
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
}: UseFieldbookPersistenceDeps) {
  const draftTimer = useRef<number | null>(null);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  const [saveFailed, setSaveFailed] = useState(false);
  const saveFailedRef = useRef(false);
  saveFailedRef.current = saveFailed;
  const [saveFailureMessage, setSaveFailureMessage] = useState('');
  const [saveStatus, setSaveStatus] = useState('saved');
  const saveStatusRef = useRef('saved');
  saveStatusRef.current = saveStatus;
  const reconnectFlushRef = useRef(false);
  const [draftStatuses, setDraftStatuses] = useState<Record<string, DraftScopeEntry>>({});
  const draftStatusesRef = useRef<Record<string, DraftScopeEntry>>({});
  const [loadError, setLoadError] = useState('');
  const [loadGeneration, setLoadGeneration] = useState(0);
  const [recoveryDrafts, setRecoveryDrafts] = useState<Record<string, unknown> | null>(null);
  const recoveryOfferVersions = useRef<DraftRecoveryVersions | undefined>(undefined);
  const recoveryEditor = useRef('');
  const [draftRevision, setDraftRevision] = useState(0);

  const committedVocabularyImports = useRef<CommittedVocabularyImport[]>([]);
  const committedVocabularyFields = useRef<CommittedVocabularyField[]>([]);
  const committedVocabularyPreferences = useRef<CommittedVocabularyPreference[]>([]);
  const committedStudySettings = useRef<CommittedStudySetting[]>([]);
  const committedPlanChanges = useRef<CommittedPlanChange[]>([]);
  const committedExamExpansions = useRef<CommittedExamExpansion[]>([]);
  const nextEnqueueSeq = useRef(0);
  const pendingOps = useRef(new Set<number>());

  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const pendingAutomaticSave = useRef<AutomaticSaveEntry | null>(null);
  const acceptedPlanningRows = useRef(new Map<string, StudyPlan>());
  const planningStateRevision = useRef(0);
  const saveGeneration = useRef(0);
  const lastSaved = useRef<StudyState | null>(null);

  useEffect(() => {
    return () => {
      if (draftTimer.current) window.clearTimeout(draftTimer.current);
    };
  }, []);

  const beginSaveOp = useCallback(() => {
    const seq = ++nextEnqueueSeq.current;
    pendingOps.current.add(seq);
    return seq;
  }, []);

  const pruneCommittedRefs = useCallback(() => {
    let minSeq = Infinity;
    for (const seq of pendingOps.current) {
      if (seq < minSeq) minSeq = seq;
    }
    const owner = accountId();
    const epoch = loadEpoch.current;
    const keep = (item: { owner: string | null; epoch?: number; commitSeq?: number }) =>
      item.owner === owner &&
      (item.epoch === undefined || item.epoch === epoch) &&
      (item.commitSeq ?? 0) >= minSeq;
    const bound = <T extends { owner: string | null; epoch?: number; commitSeq?: number }>(items: T[]): T[] => {
      const filtered = items.filter(keep);
      return filtered.length > 64 ? filtered.slice(-64) : filtered;
    };
    committedVocabularyImports.current = bound(committedVocabularyImports.current);
    committedVocabularyFields.current = bound(committedVocabularyFields.current);
    committedVocabularyPreferences.current = bound(committedVocabularyPreferences.current);
    committedStudySettings.current = bound(committedStudySettings.current);
    committedPlanChanges.current = bound(committedPlanChanges.current);
    committedExamExpansions.current = bound(committedExamExpansions.current);
  }, [loadEpoch]);

  const endSaveOp = useCallback(
    (seq: number) => {
      pendingOps.current.delete(seq);
      pruneCommittedRefs();
    },
    [pruneCommittedRefs],
  );

  const clearCommittedRefs = useCallback(() => {
    recoveryEditor.current = makeId('editor');
    recoveryOfferVersions.current = undefined;
    committedVocabularyImports.current = [];
    committedVocabularyFields.current = [];
    committedVocabularyPreferences.current = [];
    committedStudySettings.current = [];
    committedPlanChanges.current = [];
    committedExamExpansions.current = [];
    pendingOps.current.clear();
  }, []);

  const readySaveCollections = useCallback((): AccountCollection[] | undefined => {
    const statuses = getCollectionStatuses();
    return statuses
      ? (Object.keys(statuses) as AccountCollection[]).filter(
          key => statuses[key] === 'ready' && hydratedCollections.current.has(key),
        )
      : undefined;
  }, [hydratedCollections]);

  const acknowledgeSaved = useCallback((next: StudyState, collections?: readonly string[]) => {
    const nextRecord = next as unknown as Record<string, unknown>;
    if (!collections) {
      if (!lastSaved.current) {
        lastSaved.current = structuredClone(next);
        return;
      }
      const previous = { ...lastSaved.current } as unknown as Record<string, unknown>;
      for (const key of Object.keys(next)) {
        if (key !== 'lexicon' && previous[key] !== nextRecord[key]) {
          previous[key] = structuredClone(nextRecord[key]);
        }
      }
      lastSaved.current = previous as unknown as StudyState;
      return;
    }
    const previous = { ...(lastSaved.current || loadState()) } as unknown as Record<string, unknown>;
    collections.forEach(key => {
      if (key === 'profile') {
        (['settings', 'activePlanId', 'reviewedAt'] as const).forEach(field => {
          previous[field] = structuredClone(nextRecord[field]);
        });
      } else if (key !== 'lexicon') {
        previous[key] = structuredClone(nextRecord[key]);
      }
    });
    lastSaved.current = previous as unknown as StudyState;
  }, []);

  const changedDraftScopes = useCallback(
    (
      snapshot: { drafts?: Record<string, Draft | unknown> } | null | undefined,
      baseline: { drafts?: Record<string, Draft | unknown> } | null | undefined = lastSaved.current,
      owner: string | null = accountId(),
      includeTracked = true,
    ): DraftScopeTracked[] => {
      const ids = new Set([
        ...Object.keys(baseline?.drafts || {}),
        ...Object.keys(snapshot?.drafts || {}),
      ]);
      return [...ids].flatMap(id => {
        const before = normalizeDraft(baseline?.drafts?.[id]);
        const current = normalizeDraft(snapshot?.drafts?.[id]);
        const promptKeys: Array<string | undefined> = [
          undefined,
          ...new Set([
            ...Object.keys(before.responses || {}),
            ...Object.keys(current.responses || {}),
          ]),
        ];
        return promptKeys.flatMap(promptKey => {
          const stamp = JSON.stringify(draftScopeValue(snapshot, id, promptKey));
          const key = JSON.stringify([owner, id, promptKey || '']);
          const tracked = draftStatusesRef.current[key];
          const changed = stamp !== JSON.stringify(draftScopeValue(baseline, id, promptKey));
          // A later edit can repeat the last acknowledged text and still await its own save.
          const outstanding = includeTracked && tracked?.stamp === stamp && tracked.status !== 'saved';
          return changed || outstanding
            ? [{ id, promptKey, key, stamp, generation: tracked?.generation || 0 }]
            : [];
        });
      });
    },
    [],
  );

  const markDraftScopes = useCallback(
    (scopes: readonly DraftScopeTracked[], status: string, queued = false) => {
      const updated = { ...draftStatusesRef.current };
      scopes.forEach(scope => {
        const current = JSON.stringify(draftScopeValue(stateRef.current, scope.id, scope.promptKey));
        if (current !== scope.stamp || (updated[scope.key]?.generation || 0) !== scope.generation) return;
        if (status === 'pending' && updated[scope.key]?.status === 'saving') return;
        updated[scope.key] = {
          ...updated[scope.key],
          status,
          stamp: scope.stamp,
          generation: scope.generation,
          queued: status === 'pending' && queued,
        };
      });
      draftStatusesRef.current = updated;
      setDraftStatuses(updated);
    },
    [stateRef],
  );

  const markDraftEdited = useCallback(
    (id: string, before: Draft, after: Draft) => {
      const deviceSaved = writeDraftRecoveryEntry(accountId(), id, after, recoveryEditor.current);
      const scopes = changedDraftScopes({ drafts: { [id]: after } }, { drafts: { [id]: before } }, accountId(), false);
      const updated = { ...draftStatusesRef.current };
      let statusChanged = false;
      scopes.forEach(scope => {
        const prev = updated[scope.key];
        if (!prev || prev.status !== 'unsaved' || prev.deviceSaved !== deviceSaved) statusChanged = true;
        updated[scope.key] = {
          id: scope.id,
          promptKey: scope.promptKey,
          key: scope.key,
          status: 'unsaved',
          stamp: scope.stamp,
          generation: scope.generation + 1,
          deviceSaved,
        };
      });
      draftStatusesRef.current = updated;
      if (statusChanged) setDraftStatuses(updated);
    },
    [changedDraftScopes],
  );

  const saveFeedback = useCallback(
    (options?: { onError?: (message: string) => void }) => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      if (!options?.onError) setSaveFailureMessage('');
      return (message: string) => {
        if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return;
        if (options?.onError) options.onError(message);
        else setSaveFailureMessage(message);
      };
    },
    [alive, loadEpoch],
  );

  const applyCommittedPlans = useCallback(
    (target: StudyState, owner: string | null) => {
      committedPlanChanges.current
        .filter(change => change.owner === owner && change.epoch === loadEpoch.current)
        .forEach(change => {
          let applied = false;
          const before = new Map(change.before.map(plan => [plan.id, JSON.stringify(plan)]));
          const after = new Map(change.after.map(plan => [plan.id, plan]));
          target.plans = (target.plans || []).flatMap(plan => {
            if (!before.has(plan.id) || JSON.stringify(plan) !== before.get(plan.id)) return [plan];
            if (JSON.stringify(after.get(plan.id)) !== before.get(plan.id)) applied = true;
            return after.has(plan.id) ? [structuredClone(after.get(plan.id)!)] : [];
          });
          change.after.forEach(plan => {
            if (!before.has(plan.id) && !target.plans.some(row => row.id === plan.id)) {
              target.plans.push(structuredClone(plan));
            }
          });
          if (applied && target.activePlanId === change.beforeActivePlanId) {
            target.activePlanId = change.afterActivePlanId;
          }
          if (applied && target.settings.activeSkill === change.beforeActiveSkill) {
            target.settings.activeSkill = change.afterActiveSkill;
          }
        });
    },
    [loadEpoch],
  );

  const applyCommittedVocabulary = useCallback(
    (target: StudyState, owner: string | null) => {
      applyCommittedPlans(target, owner);
      committedVocabularyFields.current
        .filter(change => change.owner === owner)
        .forEach(change => applyVocabularyFields(target, change));
      committedStudySettings.current
        .filter(change => change.owner === owner)
        .forEach(change => {
          const settingsRecord = target.settings as unknown as Record<string, unknown>;
          let staleSettings =
            change.beforeVocabulary !== undefined &&
            JSON.stringify(target.settings.vocabulary) === change.beforeVocabulary;
          Object.entries(change.after).forEach(([key, value]) => {
            if (JSON.stringify(settingsRecord[key]) === change.before[key]) {
              staleSettings = true;
              settingsRecord[key] = structuredClone(value);
            }
          });
          applyStudyPlans(target, change, staleSettings);
        });
      committedVocabularyPreferences.current
        .filter(change => change.owner === owner)
        .forEach(change => {
          if (JSON.stringify(target.settings.vocabulary) === change.before) {
            target.settings.vocabulary = structuredClone(change.after);
          }
        });
      committedVocabularyImports.current
        .filter(change => change.owner === owner)
        .forEach(change => {
          const targetRecord = target as unknown as Record<string, Array<Record<string, unknown>>>;
          const rows = targetRecord[change.key] || (targetRecord[change.key] = []);
          const index = rows.findIndex(row => row.id === change.after.id);
          if (index < 0) rows.push(structuredClone(change.after));
          else if (JSON.stringify(rows[index]) === change.before) rows[index] = structuredClone(change.after);
        });
      committedExamExpansions.current
        .filter(change => change.owner === owner && change.epoch === loadEpoch.current)
        .forEach(change => applyExamExpansion(target, change));
    },
    [applyCommittedPlans, loadEpoch],
  );

  const queueSave = useCallback(
    (
      next: StudyState,
      silent = false,
      completion = false,
      options?: SaveQueueOptions,
    ): Promise<boolean> => {
      if (completingAttempt.current && !completion) return Promise.resolve(false);
      let generation = ++saveGeneration.current;
      const owner = accountId();
      const epoch = loadEpoch.current;
      let collections = readySaveCollections();
      if (options?.collections) {
        collections = options.collections.filter(
          (key): key is AccountCollection => !collections || (collections as readonly string[]).includes(key),
        ) as AccountCollection[];
      }
      const mutatedCommitKeys = (): string[] => {
        const keys: string[] = [];
        if (acceptedPlanningRows.current.size > 0 || committedPlanChanges.current.length > 0) {
          keys.push('plans', 'activePlanId', 'settings');
        }
        for (const change of committedVocabularyFields.current) keys.push(change.key);
        for (const change of committedVocabularyImports.current) keys.push(change.key);
        if (committedStudySettings.current.length > 0 || committedVocabularyPreferences.current.length > 0) {
          keys.push('settings', 'plans', 'activePlanId');
        }
        if (committedExamExpansions.current.length > 0) keys.push('examAttempts', 'plans');
        return [...new Set(keys)];
      };
      const enqueueKeys = collections
        ? expandCloneKeys([...collections, ...mutatedCommitKeys()])
        : null;
      let frozen = enqueueKeys ? cloneCollections(next, enqueueKeys) : structuredClone(next);
      let clonedKeys = enqueueKeys ? new Set<keyof StudyState>(enqueueKeys) : null;
      let planningRowsAtEnqueue = new Map(acceptedPlanningRows.current);
      let planningRevisionAtEnqueue = planningStateRevision.current;
      const draftsExcluded = Boolean(collections && !collections.includes('drafts'));
      let scopes = draftsExcluded ? [] : changedDraftScopes(frozen);
      if (!draftsExcluded && completion) {
        const combined = new Map(
          [...scopes, ...changedDraftScopes(stateRef.current)].map(scope => [scope.key, scope]),
        );
        scopes = [...combined.values()].map(scope => ({
          ...scope,
          stamp: JSON.stringify(draftScopeValue(stateRef.current, scope.id, scope.promptKey)),
        }));
      }
      if (scopes.length && (!getCollectionStatuses() || getCollectionStatuses().drafts === 'ready')) {
        const drafts = completion ? stateRef.current.drafts : frozen.drafts;
        writeDraftRecovery(
          owner,
          Object.fromEntries(
            [...new Set(scopes.map(scope => scope.id))]
              .filter(id => Object.hasOwn(drafts, id))
              .map(id => [id, drafts[id]]),
          ),
          recoveryEditor.current,
        );
      }
      let opSeq = beginSaveOp();
      markDraftScopes(scopes, 'pending', true);
      let recoveryVersions =
        scopes.length || options?.submittedDraftId ? captureDraftRecovery(owner, recoveryEditor.current) : undefined;
      const submittedDraftId = options?.submittedDraftId;
      const submittedRecovery = submittedDraftId
        ? { [submittedDraftId]: stateRef.current.drafts[submittedDraftId] }
        : undefined;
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
        return pendingAutomaticSave.current.operation ?? Promise.resolve(false);
      }
      const automatic: AutomaticSaveEntry | null = silent
        ? {
            opSeq,
            snapshot: frozen,
            clonedKeys,
            generation,
            collections,
            scopes,
            recoveryVersions,
            planningRowsAtEnqueue,
            planningRevisionAtEnqueue,
            epoch,
            operation: null,
          }
        : null;
      if (automatic) pendingAutomaticSave.current = automatic;
      const operation = saveQueue.current
        .catch(() => {})
        .then(async (): Promise<boolean> => {
          if (automatic) {
            opSeq = automatic.opSeq;
            frozen = automatic.snapshot;
            clonedKeys = automatic.clonedKeys;
            generation = automatic.generation;
            collections = automatic.collections;
            scopes = automatic.scopes;
            recoveryVersions = automatic.recoveryVersions;
            planningRowsAtEnqueue = automatic.planningRowsAtEnqueue;
            planningRevisionAtEnqueue = automatic.planningRevisionAtEnqueue;
            if (pendingAutomaticSave.current === automatic) pendingAutomaticSave.current = null;
          }
          try {
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            if (
              planningRevisionAtEnqueue !== planningStateRevision.current &&
              (!collections || collections.some(key => key === 'profile' || key === 'plans'))
            ) {
              saveFeedback(options)(
                'Your schedule was refreshed while this save was waiting. Review the latest tasks and retry saving.',
              );
              markDraftScopes(scopes, 'failed');
              if (generation === saveGeneration.current) {
                setSaveFailed(!options?.onError);
                setSaveStatus('failed');
              }
              return false;
            }
            if (clonedKeys) {
              const missingMutated = expandCloneKeys(mutatedCommitKeys()).filter(
                key => !clonedKeys!.has(key),
              );
              if (missingMutated.length > 0) {
                frozen = cloneCollections(frozen, missingMutated);
                missingMutated.forEach(key => clonedKeys!.add(key));
              }
            }
            // Rows accepted after this snapshot was frozen were never explicit deletions.
            // Reads share this queue, so acceptance cannot race an executing save.
            for (const [id, plan] of acceptedPlanningRows.current) {
              if (
                planningRowsAtEnqueue.get(id) !== plan &&
                !frozen.plans.some(row => row.id === id)
              ) {
                frozen.plans.push(structuredClone(plan));
              }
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
            let capturedDetail: SaveErrorDetail | null = null;
            const finishSave = timeOperation('save');
            const emitFeedback = saveFeedback(options);
            const reportFeedback = (message: string) => {
              capturedMessage = message;
              emitFeedback(message);
            };
            try {
              saved = await saveState(frozen, reportFeedback, {
                collections,
                onDraftsCommitted: ids => {
                  committedDraftIds = ids;
                },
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
            } finally {
              finishSave(!saved);
            }
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            if (!saved && !capturedDetail) {
              capturedDetail = classifyError({ message: capturedMessage });
              options?.onErrorDetail?.(capturedDetail);
            }
            if (saved) {
              const plansChanged =
                (!collections || collections.includes('plans')) &&
                JSON.stringify(frozen.plans) !== JSON.stringify(lastSaved.current?.plans);
              const planningSettingsChanged =
                (!collections || collections.includes('profile')) &&
                planningSettingsKey(frozen.settings || {}) !==
                  planningSettingsKey(lastSaved.current?.settings || {});
              if (plansChanged || planningSettingsChanged) setPlansRevision(value => value + 1);
              acknowledgeSaved(frozen, collections);
            }
            if (saved && recoveryVersions && (committedDraftIds.length || submittedRecovery)) {
              const committedDrafts = Object.fromEntries(
                committedDraftIds.map(id => [id, frozen.drafts[id]]),
              );
              discardDraftRecovery(
                owner,
                submittedRecovery ? [committedDrafts, submittedRecovery] : [committedDrafts],
                recoveryVersions,
              );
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
    },
    [
      acknowledgeSaved,
      alive,
      applyCommittedVocabulary,
      beginSaveOp,
      changedDraftScopes,
      completingAttempt,
      endSaveOp,
      loadEpoch,
      markDraftScopes,
      readySaveCollections,
      saveFeedback,
      setPlansRevision,
      stateRef,
    ],
  );

  const persist = useCallback(
    (mutate?: (draft: StudyState) => void, options?: PersistOptions) => {
      const collections = options?.collections;
      const cloneKeys = collections ? expandCloneKeys(collections) : null;
      const next = cloneKeys
        ? cloneCollections(stateRef.current, cloneKeys)
        : structuredClone(stateRef.current);
      if (mutate) mutate(next);
      if (
        !collections ||
        collections.some(key => key === 'plans' || key === 'examAttempts' || key === 'intensiveSessions')
      ) {
        completeReceptivePlanIfMatched(next, lastSaved.current);
      }
      stateRef.current = next;
      setState(next);
      return queueSave(next, options?.silent, false, options);
    },
    [queueSave, setState, stateRef],
  );

  const persistNow = useCallback(
    (
      draft?: StudyState | VocabularyStore,
      options?: Omit<SaveQueueOptions, 'submittedDraftId'>,
    ): Promise<boolean> => {
      const checkPlans =
        !options?.collections ||
        options.collections.some(
          key => key === 'plans' || key === 'examAttempts' || key === 'intensiveSessions',
        );
      const next = (draft || stateRef.current) as StudyState;
      const prepared =
        checkPlans && next.plans === stateRef.current.plans
          ? cloneCollections(next, ['plans'])
          : next;
      prepared.schemaVersion = STATE_VERSION;
      const guard = captureReceptiveCompletion(prepared);
      if (checkPlans) completeReceptivePlanIfMatched(prepared, lastSaved.current);
      const completedIds = guard.completedIds(prepared);
      // A graded checkpoint belongs to the editor until the write is confirmed.
      // Keep it out of readiness, later saves and planning recovery while pending.
      const owner = accountId();
      const epoch = loadEpoch.current;
      const confirmed = options?.collections?.includes('examAttempts')
        ? new Set(stateRef.current.examAttempts.filter(row => row.status === 'completed').map(row => row.id))
        : undefined;
      const submissions = confirmed
        ? prepared.examAttempts.filter(row => row.status === 'completed' && !confirmed.has(row.id))
        : [];
      const stage = (snapshot: StudyState, source: typeof guard) => {
        const visible = submissions.length
          ? { ...source.rollback(snapshot, source.completedIds(snapshot)), examAttempts: stateRef.current.examAttempts }
          : snapshot;
        stateRef.current = visible;
        setState({ ...visible });
      };
      const publish = (saved: boolean) => {
        if (!alive.current || accountId() !== owner || loadEpoch.current !== epoch) return false;
        if (!saved || !submissions.length) return saved;
        const latest = cloneCollections(stateRef.current, ['examAttempts', 'plans']);
        for (const row of submissions) {
          const index = latest.examAttempts.findIndex(current => current.id === row.id);
          if (index < 0) latest.examAttempts.push(row);
          else if (latest.examAttempts[index].status !== 'completed') latest.examAttempts[index] = row;
        }
        // Copy only the acknowledged completion onto the still-matching plan.
        for (const plan of latest.plans) {
          const receipt = lastSaved.current?.plans.find(item => item.id === plan.id);
          if (plan.status !== 'in_progress' || receipt?.status !== 'completed' ||
            !submissions.some(row => row.id === receipt.linkedSessionId) ||
            receipt.startedAt !== plan.startedAt || receipt.restoredAt !== plan.restoredAt ||
            JSON.stringify(receipt.target) !== JSON.stringify(plan.target)) continue;
          Object.assign(plan, { status: receipt.status, completedAt: receipt.completedAt, linkedSessionId: receipt.linkedSessionId });
          if (latest.activePlanId === plan.id) latest.activePlanId = null;
        }
        stateRef.current = latest;
        setState({ ...latest });
        return true;
      };
      stage(prepared, guard);
      if (!completedIds.length) return queueSave(prepared, false, false, options).then(publish);
      // A completed task is only real once its save finishes. A failure returns
      // the task to its saved state; a schedule conflict is refreshed and retried.
      const external = options?.onError;
      const externalDetail = options?.onErrorDetail;
      let feedback = '';
      let errorDetail: SaveErrorDetail | null = null;
      const withProfile = (snapshot: StudyState, source: typeof guard) =>
        options?.collections &&
        source.activePlanChanged(snapshot) &&
        !options.collections.includes('profile')
          ? [...options.collections, 'profile']
          : options?.collections;
      const attempt = (snapshot: StudyState, source: typeof guard) =>
        queueSave(snapshot, false, false, {
          ...options,
          collections: withProfile(snapshot, source),
          onError: message => {
            feedback = message;
          },
          onErrorDetail: detail => {
            errorDetail = detail;
          },
        });
      const fail = (ids: string[], source: typeof guard) => {
        if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
        const restored = source.rollback(stateRef.current, ids) as StudyState;
        stateRef.current = restored;
        setState(restored);
        setPlansRevision(value => value + 1);
        const resolvedMessage = feedback || 'Could not save to your account. Try again.';
        saveFeedback(external ? { onError: external } : undefined)(resolvedMessage);
        externalDetail?.(errorDetail || classifyError({ message: resolvedMessage }));
        if (!external) setSaveFailed(true);
        setSaveStatus('failed');
        return false;
      };
      return attempt(prepared, guard).then(async saved => {
        if (saved) return publish(true);
        if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
        const isConflict =
          errorDetail?.code === 'PLANNING_CONFLICT' ||
          errorDetail?.code === 'SETTINGS_CONFLICT' ||
          /changed on another device|baseline conflict|refresh.*preview/i.test(feedback);
        if (!isConflict) return fail(completedIds, guard);
        try {
          await refreshPlanningStateRef.current();
          if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
          const retry = cloneCollections(stateRef.current, [
            'plans',
            'examAttempts',
            'intensiveSessions',
          ]);
          for (const row of submissions) {
            retry.examAttempts = [...retry.examAttempts.filter(item => item.id !== row.id), row];
          }
          const retryGuard = captureReceptiveCompletion(retry);
          completeReceptivePlanIfMatched(retry, lastSaved.current);
          const retryIds = retryGuard.completedIds(retry);
          stage(retry, retryGuard);
          feedback = '';
          errorDetail = null;
          if (await attempt(retry, retryGuard)) return publish(true);
          return fail(retryIds, retryGuard);
        } catch {
          return fail(completedIds, guard);
        }
      });
    },
    [
      alive,
      loadEpoch,
      queueSave,
      refreshPlanningStateRef,
      saveFeedback,
      setPlansRevision,
      setState,
      stateRef,
    ],
  );

  // Scope expansion must never expose new questions before the durable write.
  const commitExamSectionExpansion = useCallback(
    (
      expanded: ExamAttempt,
      options?: { onError?: (message: string) => void; expectedQuestionIds?: string[] },
    ): Promise<boolean> => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      const generation = ++saveGeneration.current;
      const frozen = structuredClone(expanded);
      const expected = options?.expectedQuestionIds?.slice();
      const fail = (message: string) => {
        if (alive.current && owner === accountId() && epoch === loadEpoch.current) {
          saveFeedback(options)(message);
          if (generation === saveGeneration.current) {
            setSaveStatus('failed');
            setSaveFailed(!options?.onError);
          }
        }
        return false;
      };
      const opSeq = beginSaveOp();
      setSaveStatus('saving');
      pendingAutomaticSave.current = null;
      const operation = saveQueue.current
        .catch(() => {})
        .then(async () => {
          try {
            if (
              !alive.current ||
              owner !== accountId() ||
              epoch !== loadEpoch.current ||
              completingAttempt.current
            ) {
              return false;
            }
            const statuses = getCollectionStatuses();
            if (statuses && (statuses.examAttempts !== 'ready' || statuses.plans !== 'ready')) {
              return fail('Your session is still loading. Retry adding the missing questions.');
            }
            const current = cloneCollections(stateRef.current, [
              'examAttempts',
              'plans',
              'settings',
              'activePlanId',
            ]);
            applyCommittedVocabulary(current, owner);
            const prior = current.examAttempts.find(row => row.id === frozen.id);
            const plan = current.plans.find(row => row.id === frozen.planId);
            const questions = frozen.questionSnapshot || [];
            const ids = examQuestionIds(frozen);
            const original = expected || examQuestionIds(prior);
            if (
              frozen.mode !== 'practice' ||
              !['active', 'paused'].includes(frozen.status) ||
              !questions.length ||
              new Set(ids).size !== ids.length ||
              questions.some(
                question =>
                  question.skill !== frozen.skill || !frozen.sectionIds.includes(question.sectionId),
              )
            ) {
              return fail('This session cannot add those questions. Reload it and retry.');
            }
            if (
              prior &&
              (!['active', 'paused'].includes(prior.status) ||
                prior.skill !== frozen.skill ||
                prior.mode !== frozen.mode ||
                prior.planId !== frozen.planId ||
                prior.sourceId !== frozen.sourceId ||
                JSON.stringify(examQuestionIds(prior)) !== JSON.stringify(original))
            ) {
              return fail('This session changed while loading. Retry from its current questions.');
            }
            if (
              plan?.target?.type !== 'section' ||
              plan.target.skill !== frozen.skill ||
              !['pending', 'in_progress'].includes(plan.status) ||
              !frozen.sectionIds.includes(plan.target.sectionId || '') ||
              JSON.stringify(ids.filter(id => original.includes(id))) !== JSON.stringify(original) ||
              JSON.stringify(plan.target.questionIds || []) !== JSON.stringify(original)
            ) {
              return fail('This task changed while loading. Retry from its current questions.');
            }
            const after: ExamAttempt = { ...frozen };
            if (prior) {
              const newer = Date.parse(prior.updatedAt) > Date.parse(frozen.updatedAt);
              for (const field of ['responses', 'evidence', 'keywords', 'errorReasons'] as const) {
                const base = newer ? { ...frozen[field], ...prior[field] } : { ...prior[field], ...frozen[field] };
                (after as unknown as Record<string, unknown>)[field] = base;
              }
              after.elapsedSeconds = Math.max(
                Number(prior.elapsedSeconds) || 0,
                Number(frozen.elapsedSeconds) || 0,
              );
              if (newer) {
                const afterRecord = after as unknown as Record<string, unknown>;
                const priorRecord = prior as unknown as Record<string, unknown>;
                for (const field of [
                  'status',
                  'hintsEnabled',
                  'answerRevealed',
                  'checkedQuestionIds',
                  'audioPosition',
                  'updatedAt',
                ] as const) {
                  afterRecord[field] = structuredClone(priorRecord[field]);
                }
              }
            }
            const change: CommittedExamExpansion = {
              owner,
              epoch,
              before: structuredClone(prior),
              after,
              beforeScope: JSON.stringify(original),
              afterScope: JSON.stringify(ids),
              planId: plan.id,
              sectionId: plan.target.sectionId || '',
              beforePlanScope: JSON.stringify(original),
              quantity: questions.reduce((total, question) => total + questionSlotCount(question), 0),
              commitSeq: nextEnqueueSeq.current,
            };
            applyExamExpansion(current, change);
            let saved = false;
            try {
              saved = await saveState(current, saveFeedback(options), {
                collections: ['examAttempts', 'plans'],
              });
            } catch {
              saved = false;
            }
            if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
            if (generation === saveGeneration.current) {
              setSaveStatus(saved ? 'saved' : 'failed');
              setSaveFailed(!saved && !options?.onError);
            }
            if (saved) {
              change.commitSeq = nextEnqueueSeq.current;
              committedExamExpansions.current.push(change);
              acknowledgeSaved(current, ['examAttempts', 'plans']);
              const latest = cloneCollections(stateRef.current, ['examAttempts', 'plans']);
              applyCommittedVocabulary(latest, owner);
              stateRef.current = latest;
              setState(latest);
              setPlansRevision(value => value + 1);
            }
            return saved;
          } finally {
            endSaveOp(opSeq);
          }
        });
      saveQueue.current = operation;
      return operation;
    },
    [
      acknowledgeSaved,
      alive,
      applyCommittedVocabulary,
      beginSaveOp,
      completingAttempt,
      endSaveOp,
      loadEpoch,
      saveFeedback,
      setPlansRevision,
      setState,
      stateRef,
    ],
  );

  const scheduleDraftPersist = useCallback(() => {
    const currentOwner = accountId();
    const dirty = Object.entries(draftStatusesRef.current).filter(
      ([, tracked]) =>
        tracked &&
        (!tracked.key || tracked.key.startsWith(`[${JSON.stringify(currentOwner)},`)) &&
        (tracked.status === 'unsaved' || tracked.status === 'failed'),
    );
    if (!dirty.length) return;
    const updated = { ...draftStatusesRef.current };
    let transitioned = false;
    dirty.forEach(([entryKey, tracked]) => {
      if (!tracked.id) return;
      const currentStamp = JSON.stringify(draftScopeValue(stateRef.current, tracked.id, tracked.promptKey));
      if (currentStamp !== tracked.stamp) return;
      const resolvedKey = tracked.key || entryKey;
      updated[resolvedKey] = { ...tracked, status: 'pending', queued: false };
      transitioned = true;
    });
    if (!transitioned) return;
    draftStatusesRef.current = updated;
    setDraftStatuses(updated);
    if (draftTimer.current) window.clearTimeout(draftTimer.current);
    draftTimer.current = window.setTimeout(() => {
      draftTimer.current = null;
      const needsSave = Object.values(draftStatusesRef.current).some(
        tracked =>
          tracked &&
          (tracked.status === 'pending' || tracked.status === 'unsaved' || tracked.status === 'failed') &&
          !tracked.queued,
      );
      if (!needsSave) return;
      void queueSave(stateRef.current, true, false, { collections: ['drafts'] });
    }, 1500);
  }, [queueSave, stateRef]);

  const flushDraftPersist = useCallback(() => {
    if (!draftTimer.current) return null;
    window.clearTimeout(draftTimer.current);
    draftTimer.current = null;
    return persistNow(undefined, { collections: ['drafts'] });
  }, [persistNow]);

  const confirmDrafts = useCallback(async () => {
    const owner = accountId(), epoch = loadEpoch.current;
    const current = () => alive.current && owner === accountId() && epoch === loadEpoch.current;
    if (!owner || !current() || completingAttempt.current) return false;
    const dirty = changedDraftScopes(stateRef.current);
    if (!dirty.length) return true;
    const ready = readySaveCollections();
    if (ready && !ready.includes('drafts')) return false;
    if (draftTimer.current) window.clearTimeout(draftTimer.current);
    draftTimer.current = null;
    // Drain first. Enqueuing a duplicate snapshot now would create a recovery
    // revision that the in-flight request is deliberately unable to remove.
    const sameEdit = () => current() && dirty.every(scope =>
      (draftStatusesRef.current[scope.key]?.generation ?? 0) === scope.generation);
    await saveQueue.current.catch(() => false);
    if (!sameEdit()) return false;
    if (changedDraftScopes(stateRef.current).length &&
        !await queueSave(stateRef.current, false, false, { collections: ['drafts'] })) return false;
    return sameEdit() && !changedDraftScopes(stateRef.current).length;
  }, [alive, changedDraftScopes, completingAttempt, loadEpoch, queueSave, readySaveCollections, stateRef]);

  useEffect(() => {
    const onUnload = (event: BeforeUnloadEvent) => {
      const atRisk = Object.values(draftStatusesRef.current).some(row => row.status !== 'saved' && !row.deviceSaved);
      void flushDraftPersist();
      if (atRisk) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [flushDraftPersist]);

  // The live editor may have changed after the recovery offer was created.
  // A failed receipt must never relabel that input as the cloud version.
  const getRecoveryVersions = useCallback(() => {
    if (!recoveryDrafts) return [];
    const copies = readDraftRecovery(accountId(), lastSaved.current?.drafts)?.copies || [];
    return Object.entries(recoveryDrafts).map(([id, local]) => {
      const cloud = lastSaved.current?.drafts[id] ?? null;
      const current = stateRef.current.drafts[id] ?? null;
      const otherLocal = copies.filter(copy => copy.id === id &&
        JSON.stringify(copy.draft) !== JSON.stringify(local) && JSON.stringify(copy.draft) !== JSON.stringify(current));
      const tracked = Object.values(draftStatusesRef.current).filter(row => row.id === id && row.generation > 0);
      const edited = tracked.length > 0;
      const differs = JSON.stringify(cloud) !== JSON.stringify(current);
      return { id, local, cloud, ...(differs ? { current } : {}), ...(otherLocal.length ? { otherLocal } : {}), edited,
        pending: edited && (differs || tracked.some(row => row.status !== 'saved')) };
    });
  }, [recoveryDrafts, stateRef]);

  const resolveDraftRecovery = useCallback(
    async (resolution: boolean | Record<string, 'local' | 'cloud'>) => {
      if (!recoveryDrafts || getRecoveryVersions().some(row => row.pending)) return false;
      const owner = accountId();
      const epoch = loadEpoch.current;
      const currentEntries = Object.entries(recoveryDrafts);
      if (!currentEntries.length) return true;

      const toLocalSnapshot: Record<string, unknown> = {};
      const toCloudSnapshot: Record<string, unknown> = {};
      const nextDrafts: Record<string, Draft> = { ...stateRef.current.drafts };
      const unresolvedRemaining: Record<string, unknown> = {};
      let hasLocal = false;
      let hasCloud = false;

      const choiceFor = (key: string): 'local' | 'cloud' | undefined => {
        if (typeof resolution === 'boolean') return resolution ? 'local' : 'cloud';
        return resolution?.[key];
      };

      for (const [id, rawLocal] of currentEntries) {
        const localDraft = normalizeDraft(rawLocal);
        const localResponses =
          localDraft.responses && typeof localDraft.responses === 'object' ? localDraft.responses : null;
        const responseKeys = localResponses ? Object.keys(localResponses) : [];
        const wholeChoice = choiceFor(id);

        if (responseKeys.length > 0) {
          const cloudDraft = normalizeDraft(nextDrafts[id]);
          const mergedResponses: Record<string, Draft> = { ...(cloudDraft.responses || {}) };
          const unresolvedResponses: Record<string, Draft> = {};
          let idHasLocal = wholeChoice === 'local';
          let idHasCloud = wholeChoice === 'cloud';

          const hasContent = (d: Draft) =>
            Boolean(
              d.text?.trim() ||
                d.transcript?.trim() ||
                d.notes?.trim() ||
                Object.values(d.sections || {}).some(v => String(v || '').trim()),
            );

          for (const pk of responseKeys) {
            const explicitPkChoice =
              typeof resolution === 'object' && resolution !== null
                ? resolution[`${id}::${pk}`]
                : undefined;
            const pkChoice =
              explicitPkChoice ??
              (wholeChoice === 'local' ? 'local' : wholeChoice === 'cloud' ? 'cloud' : undefined);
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
              if (
                JSON.stringify(localResp) === JSON.stringify(cloudResp) ||
                (!hasContent(localResp) && !hasContent(cloudResp))
              ) {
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
          nextDrafts[id] = normalizeDraft(structuredClone(rawLocal));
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
        const remaining = readDraftRecovery(owner, stateRef.current.drafts);
        recoveryOfferVersions.current = remaining?.versions;
        const combined = { ...remaining?.drafts, ...unresolvedRemaining };
        setRecoveryDrafts(Object.keys(combined).length ? combined : null);
        return true;
      }

      // Apply 'local' restorations to React state + draftRevision synchronously before confirming save.
      const nextState = cloneCollections(stateRef.current, ['drafts']);
      nextState.drafts = nextDrafts;
      stateRef.current = nextState;
      setState(nextState);
      setDraftRevision(value => value + 1);

      const restoring = persistNow(nextState, { collections: ['drafts'] });
      const editorVersions = captureDraftRecovery(owner, recoveryEditor.current);
      const saved = await restoring;
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
      if (!saved) {
        return false;
      }

      const snapshots: Record<string, unknown>[] = [];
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
        // Resolve only the copy that was presented and the saved editor
        // slot. A same-text write arriving in another tab has its own token.
        discardDraftRecovery(owner, snapshots, recoveryOfferVersions.current);
        discardDraftRecovery(owner, snapshots, editorVersions);
      }
      const remaining = readDraftRecovery(owner, stateRef.current.drafts);
      recoveryOfferVersions.current = remaining?.versions;
      const combined = { ...remaining?.drafts, ...unresolvedRemaining };
      setRecoveryDrafts(Object.keys(combined).length ? combined : null);
      return true;
    },
    [alive, getRecoveryVersions, loadEpoch, persistNow, recoveryDrafts, setState, stateRef],
  );

  const retryLoad = useCallback(() => setLoadGeneration(value => value + 1), []);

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
          tracked =>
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
  }, [bootedRef, retryPendingSave]);

  const draftSaveStatus = useCallback(
    (id: string, promptKey?: string) => {
      const current = promptKey
        ? speakingResponseDraft(state.drafts[id], promptKey)
        : normalizeDraft(state.drafts[id]);
      const baseline = promptKey
        ? speakingResponseDraft(lastSaved.current?.drafts?.[id], promptKey)
        : normalizeDraft(lastSaved.current?.drafts?.[id]);
      const scoped = draftStatuses[JSON.stringify([accountId(), id, promptKey || ''])];
      if (scoped?.stamp === JSON.stringify(current) && scoped.status !== 'saved') return scoped.status;
      return JSON.stringify(current) === JSON.stringify(baseline) ? 'saved' : 'unsaved';
    },
    [state.drafts, draftStatuses],
  );

  return {
    draftTimer,
    online,
    saveFailed,
    setSaveFailed,
    saveFailureMessage,
    setSaveFailureMessage,
    saveStatus,
    setSaveStatus,
    draftStatuses,
    setDraftStatuses,
    draftStatusesRef,
    loadError,
    setLoadError,
    loadGeneration,
    recoveryDrafts,
    setRecoveryDrafts,
    recoveryOfferVersions,
    draftRevision,
    setDraftRevision,
    committedVocabularyImports,
    committedVocabularyFields,
    committedVocabularyPreferences,
    committedStudySettings,
    committedPlanChanges,
    committedExamExpansions,
    nextEnqueueSeq,
    beginSaveOp,
    endSaveOp,
    clearCommittedRefs,
    saveQueue,
    pendingAutomaticSave,
    acceptedPlanningRows,
    planningStateRevision,
    saveGeneration,
    lastSaved,
    readySaveCollections,
    acknowledgeSaved,
    markDraftEdited,
    saveFeedback,
    applyCommittedPlans,
    applyCommittedVocabulary,
    queueSave,
    persist,
    persistNow,
    commitExamSectionExpansion,
    scheduleDraftPersist,
    flushDraftPersist,
    confirmDrafts,
    getRecoveryVersions,
    resolveDraftRecovery,
    retryLoad,
    retryPendingSave,
    draftSaveStatus,
  };
}

export type FieldbookPersistence = ReturnType<typeof useFieldbookPersistence>;
