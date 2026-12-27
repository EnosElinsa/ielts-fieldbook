import { isGuideRoute } from '../features/guides/routes';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { Location, NavigateFunction } from 'react-router-dom';
import type { StudyPlan } from '../domain/plans';
import { normalizeDraft, type SpeakingTopic, type StudyState, type WritingQuestion } from '../domain/state';
import { writingBindingError } from '../domain/writingFeedback';
import { normalizeVocabularyIdentities } from '../domain/vocabulary/identities';
import type { VocabularySessionRecord } from '../domain/vocabulary/session';
import { cloneCollections } from '../lib/cloneCollections';
import { timeOperation } from '../lib/performanceTelemetry';
import { requestTimeout } from '../lib/requestTimeout';
import { yieldForLargeData } from '../lib/yieldToBrowser';
import {
  ensureAccountModule as readAccountModule,
  ensureCompleteAccount as readCompleteAccount,
  ensureQuestionBank as readQuestionBank,
  ensureSpeakingSample as readSpeakingSample,
  getCollectionStatuses,
  hydrateState,
  loadState,
  loadVocabularyCatalog as readVocabularyCatalog,
  subscribeQuestionBank,
  type QuestionBankRow,
} from '../storage';
import { ACCOUNT_MODULES, type AccountModule } from '../storage/accountModules';
import { differentDrafts, readDraftRecovery } from '../storage/recovery';
import {
  accountId,
  loadPlanningHistoryPage as readPlanningHistoryPage,
  loadPlanningRows,
  loadVocabularyHistoryPage,
  loadVocabularySession,
  refreshPlanningState as readPlanningState,
  rememberPlanningRows,
  type PlanningHistoryOptions,
} from '../storage/remote';
import type { FieldbookPersistence } from './useFieldbookPersistence';

export const FALLBACK_QUESTIONS: WritingQuestion[] = [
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

type VocabularyCatalogModule = typeof import('./fieldbookVocabulary');
type VocabularyCatalogData = VocabularyCatalogModule['VOCABULARY_CATALOG'];
type VocabularyCatalogListKey = 'entries' | 'books' | 'units' | 'memberships';

function mergeCatalogList(
  catalog: VocabularyCatalogData,
  listKey: VocabularyCatalogListKey,
  values: readonly Record<string, unknown>[],
  genericWordbook: VocabularyCatalogModule['genericWordbook'],
) {
  const identity = (item: Record<string, unknown>) =>
    listKey === 'units' ? `${String(item.bookId ?? '')}:${String(item.id ?? '')}` : String(item.id ?? '');
  const currentRows = normalizeVocabularyIdentities(
    catalog[listKey] as unknown as Array<Record<string, unknown>>,
  );
  const rows = new Map<string, Record<string, unknown>>(
    currentRows.map(item => [identity(item), item]),
  );
  const incomingRows = normalizeVocabularyIdentities(values as Array<Record<string, unknown>>);
  incomingRows.forEach(item => {
    const value =
      listKey === 'books'
        ? genericWordbook(item as { id: string; title: string })
        : item;
    rows.set(identity(item), value);
  });
  (catalog as unknown as Record<VocabularyCatalogListKey, unknown[]>)[listKey] = [...rows.values()];
}

export type PlanningRowsResult = {
  rows: { id: string; payload: unknown }[];
  plans: StudyPlan[];
  planStamp?: string;
  total?: number;
  offset?: number;
  ids?: string[] | null;
  targetArchived?: boolean;
};

export type UseFieldbookModulesDeps = {
  setState: Dispatch<SetStateAction<StudyState>>;
  stateRef: MutableRefObject<StudyState>;
  booted: boolean;
  setBooted: Dispatch<SetStateAction<boolean>>;
  loadEpoch: MutableRefObject<number>;
  alive: MutableRefObject<boolean>;
  hydratedCollections: MutableRefObject<Set<string>>;
  setPlansRevision: Dispatch<SetStateAction<number>>;
  setSelectedQuestionId: Dispatch<SetStateAction<string>>;
  setSelectedTopicId: Dispatch<SetStateAction<string | null>>;
  latestAccountLocation: MutableRefObject<Location>;
  navigate: NavigateFunction;
  toast: (message: string) => void;
  persistence: Pick<
    FieldbookPersistence,
    | 'loadGeneration'
    | 'setLoadError'
    | 'setDraftStatuses'
    | 'draftStatusesRef'
    | 'setRecoveryDrafts'
    | 'recoveryOfferVersions'
    | 'clearCommittedRefs'
    | 'acceptedPlanningRows'
    | 'planningStateRevision'
    | 'committedStudySettings'
    | 'committedPlanChanges'
    | 'committedVocabularyPreferences'
    | 'saveQueue'
    | 'pendingAutomaticSave'
    | 'lastSaved'
    | 'acknowledgeSaved'
    | 'queueSave'
    | 'persistNow'
  >;
};

export function useFieldbookModules({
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
}: UseFieldbookModulesDeps) {
  const {
    loadGeneration,
    setLoadError,
    setDraftStatuses,
    draftStatusesRef,
    setRecoveryDrafts,
    recoveryOfferVersions,
    clearCommittedRefs,
    acceptedPlanningRows,
    planningStateRevision,
    committedStudySettings,
    committedPlanChanges,
    committedVocabularyPreferences,
    saveQueue,
    pendingAutomaticSave,
    lastSaved,
    acknowledgeSaved,
    queueSave,
    persistNow,
  } = persistence;

  const [vocabularyCatalogRevision, setVocabularyCatalogRevision] = useState(0);
  const [moduleStatus, setModuleStatus] = useState<Record<AccountModule, string>>({
    planning: 'unloaded',
    productive: 'unloaded',
    vocabulary: 'unloaded',
    vocabularyCore: 'unloaded',
    receptive: 'unloaded',
  });
  const [bankStatus, setBankStatus] = useState<Record<'writing' | 'speaking', string>>({
    writing: 'unloaded',
    speaking: 'unloaded',
  });
  const [bankErrors, setBankErrors] = useState<Record<'writing' | 'speaking', string>>({
    writing: '',
    speaking: '',
  });

  const moduleReads = useRef(new Map<AccountModule, Promise<StudyState>>());
  const vocabularyTeachingReads = useRef(new Map<string, Promise<void>>());
  const vocabularyTeachingIds = useRef(new Set<string>());
  const vocabularyAllPrepared = useRef(false);
  const bankReads = useRef(new Map<'writing' | 'speaking', Promise<QuestionBankRow[]>>());
  const vocabularyCatalogReads = useRef(new Map<string, Promise<boolean>>());

  const toastRef = useRef(toast);
  toastRef.current = toast;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  const repairAssessments = useCallback(async (draft: StudyState) => {
    const hasAssessments = Array.isArray(draft.assessments) && draft.assessments.length > 0;
    const hasSessionAssessments = Array.isArray(draft.sessions) && draft.sessions.some(s => s.assessmentId);
    if (!hasAssessments && !hasSessionAssessments) return;
    const { applyFeedbackScope, parseAssessmentFile, resolveAssessmentEssay, syncAssessmentErrors } = await import(
      '../domain/assessment'
    );
    const assessmentIds = new Set(draft.assessments.map(a => a.id));
    draft.sessions.forEach(session => {
      if (session.assessmentId && !assessmentIds.has(session.assessmentId)) session.assessmentId = null;
    });
    // Preserve existing pointers. When one is missing, prefer the most recent compatible report.
    draft.assessments.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).forEach(assessment => {
      const source = assessment.rawText || (typeof assessment.text === 'string' ? assessment.text : '') || '';
      const parsed = source ? parseAssessmentFile(source, assessment.filename) : assessment;
      const sessionId = assessment.sessionId || parsed.sessionId || null;
      const linked = sessionId ? draft.sessions.find(s => s.id === sessionId) : null;
      if ((sessionId && parsed.sessionId && parsed.sessionId !== sessionId)
          || (source && !parsed.reviewContractVersion && (/^review_contract_version:/im.test(source) || assessment.reviewContractVersion === 'writing3'))
          || (linked && (parsed.skill === 'speaking' ? linked.skill !== 'speaking' : writingBindingError(parsed, linked)))) {
        assessment.missingEssay = true;
        return;
      }
      Object.assign(assessment, parsed, {
        id: assessment.id || crypto.randomUUID(),
        date: assessment.date || new Date().toISOString(),
        sessionId,
      });
      if (linked) {
        applyFeedbackScope(assessment, linked);
        linked.assessmentId ||= assessment.id;
        assessment.missingEssay = false;
        syncAssessmentErrors(draft, assessment, linked);
        return;
      }
      if (sessionId && !parsed.sessionId && parsed.skill !== 'speaking') {
        assessment.missingEssay = true;
        return;
      }
      const resolution = resolveAssessmentEssay(
        draft,
        parsed as Parameters<typeof resolveAssessmentEssay>[1],
      );
      if (resolution.session) {
        assessment.sessionId = resolution.session.id;
        assessment.missingEssay = false;
        resolution.session.assessmentId ||= assessment.id;
        applyFeedbackScope(assessment, resolution.session);
        syncAssessmentErrors(draft, assessment, resolution.session);
      } else {
        assessment.missingEssay = true;
        syncAssessmentErrors(draft, assessment, null);
      }
    });
  }, []);

  const mergeAccountData = useCallback(
    (data: Record<string, unknown>, before: Record<string, unknown>) => {
      const next = { ...stateRef.current } as unknown as Record<string, unknown>;
      const baseline = { ...(lastSaved.current || loadState()) } as unknown as Record<string, unknown>;
      Object.entries(data).forEach(([key, rows]) => {
        if (key === 'drafts' && rows && typeof rows === 'object' && !Array.isArray(rows)) {
          const loaded = structuredClone(rows) as Record<string, unknown>;
          const prior = (before.drafts || {}) as Record<string, unknown>;
          const current = (next.drafts || {}) as Record<string, unknown>;
          new Set([...Object.keys(prior), ...Object.keys(current)]).forEach(id => {
            if (JSON.stringify(prior[id]) === JSON.stringify(current[id])) return;
            if (!Object.hasOwn(current, id)) {
              delete loaded[id];
              return;
            }
            const previous = normalizeDraft(prior[id]);
            const live = normalizeDraft(current[id]);
            const merged = normalizeDraft(loaded[id]);
            const mergedRecord = merged as unknown as Record<string, unknown>;
            const previousRecord = previous as unknown as Record<string, unknown>;
            const liveRecord = live as unknown as Record<string, unknown>;
            new Set([...Object.keys(previous), ...Object.keys(live)]).forEach(field => {
              if (
                field === 'responses' ||
                field === 'sections' ||
                JSON.stringify(previousRecord[field]) === JSON.stringify(liveRecord[field])
              ) {
                return;
              }
              if (Object.hasOwn(live, field)) mergedRecord[field] = structuredClone(liveRecord[field]);
              else delete mergedRecord[field];
            });
            if (previous.sections || live.sections) {
              const sections = { ...merged.sections };
              const empty = normalizeDraft({ sections: {} }).sections || {};
              new Set([
                ...Object.keys(previous.sections || {}),
                ...Object.keys(live.sections || {}),
              ]).forEach(section => {
                if ((previous.sections?.[section] ?? empty[section]) === (live.sections?.[section] ?? empty[section])) {
                  return;
                }
                if (Object.hasOwn(live.sections || {}, section)) sections[section] = live.sections![section];
                else delete sections[section];
              });
              merged.sections = sections;
            }
            if (previous.responses || live.responses) {
              const responses = { ...merged.responses };
              new Set([
                ...Object.keys(previous.responses || {}),
                ...Object.keys(live.responses || {}),
              ]).forEach(prompt => {
                if (
                  JSON.stringify(previous.responses?.[prompt]) ===
                  JSON.stringify(live.responses?.[prompt])
                ) {
                  return;
                }
                if (Object.hasOwn(live.responses || {}, prompt)) {
                  responses[prompt] = structuredClone(live.responses![prompt]);
                } else {
                  delete responses[prompt];
                }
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
        const typedRows = rows as Array<{ id: string }>;
        const priorRows = (Array.isArray(before[key]) ? before[key] : []) as Array<{ id: string }>;
        const currentRows = (Array.isArray(next[key]) ? next[key] : []) as Array<{ id: string }>;
        const prior = new Map(priorRows.map(row => [row.id, JSON.stringify(row)]));
        const current = new Map(currentRows.map(row => [row.id, row]));
        const loaded = new Map(typedRows.map(row => [row.id, row]));
        current.forEach((row, id) => {
          if (!prior.has(id) || prior.get(id) !== JSON.stringify(row)) loaded.set(id, row);
        });
        prior.forEach((_value, id) => {
          if (!current.has(id)) loaded.delete(id);
        });
        next[key] = [...loaded.values()];
        baseline[key] = structuredClone(rows);
        hydratedCollections.current.add(key);
      });
      const typedNext = next as unknown as StudyState;
      lastSaved.current = baseline as unknown as StudyState;
      stateRef.current = typedNext;
      setState(typedNext);
      return typedNext;
    },
    [hydratedCollections, lastSaved, setState, stateRef],
  );

  const ensureVocabularyTeaching = useCallback(
    (entries: readonly { id: string }[], options: { entryIds?: string[]; force?: boolean } = {}) => {
      const ids = [...new Set(options.entryIds || entries.map(entry => entry.id))]
        .filter(id => options.force || !vocabularyTeachingIds.current.has(id))
        .sort();
      const owner = accountId();
      const epoch = loadEpoch.current;
      if (!ids.length) {
        if (options.entryIds === undefined) vocabularyAllPrepared.current = true;
        return Promise.resolve();
      }
      const key = JSON.stringify([ids, Boolean(options.force)]);
      const existing = vocabularyTeachingReads.current.get(key);
      if (existing) return existing;
      const request = import('./fieldbookVocabulary')
        .then(({ VOCABULARY_CATALOG, loadReleasedVocabularyTeaching, genericWordbook }) =>
          loadReleasedVocabularyTeaching({
            entryIds: ids,
            allowMissingEntryIds: true,
            ...(options.force ? { force: true } : {}),
          }).then(teaching => {
            if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
              throw new Error('Account load superseded');
            }
            for (const listKey of ['books', 'units', 'memberships'] as const) {
              mergeCatalogList(VOCABULARY_CATALOG, listKey, teaching[listKey], genericWordbook);
            }
            ids.forEach(id => vocabularyTeachingIds.current.add(id));
            if (options.entryIds === undefined) vocabularyAllPrepared.current = true;
            setVocabularyCatalogRevision(revision => revision + 1);
          }),
        )
        .finally(() => {
          if (vocabularyTeachingReads.current.get(key) === request) {
            vocabularyTeachingReads.current.delete(key);
          }
        });
      vocabularyTeachingReads.current.set(key, request);
      return request;
    },
    [alive, loadEpoch],
  );

  const hasPreparedVocabularyScope = useCallback((entryIds?: string[]) => {
    if (entryIds !== undefined && entryIds.length === 0) return true;
    if (entryIds === undefined) return vocabularyAllPrepared.current;
    return entryIds.every(id => vocabularyTeachingIds.current.has(id));
  }, []);

  const ensureAccountModule = useCallback(
    (module: string, options: { entryIds?: string[]; force?: boolean } = {}): Promise<StudyState> => {
      const resolvedModule = module as AccountModule;
      const owner = accountId();
      const epoch = loadEpoch.current;
      const existingRead = moduleReads.current.get(resolvedModule);
      if (existingRead) {
        if (!resolvedModule.startsWith('vocabulary')) return existingRead;
        // Account rows are merged once. A later page can widen teaching readiness
        // without replaying that older snapshot over a learner's current edits.
        return existingRead.then(async () => {
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
            throw new Error('Account load superseded');
          }
          await ensureVocabularyTeaching(stateRef.current.vocabulary || [], options);
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
            throw new Error('Account load superseded');
          }
          return stateRef.current;
        });
      }
      const stateRecord = stateRef.current as unknown as Record<string, unknown>;
      const before = Object.fromEntries(
        [...ACCOUNT_MODULES[resolvedModule], 'planningEvidence', ...(resolvedModule === 'productive' ? ['drafts'] : [])].map(
          key => [key, structuredClone(stateRecord[key] || (key === 'drafts' ? {} : []))],
        ),
      );
      const telemetryOp: Parameters<typeof timeOperation>[0] =
        resolvedModule === 'productive' || resolvedModule === 'receptive' || resolvedModule === 'vocabulary'
          ? resolvedModule
          : resolvedModule === 'vocabularyCore'
            ? 'vocabulary'
            : 'workspace';
      const finishTiming = timeOperation(telemetryOp);
      setModuleStatus(status => ({ ...status, [resolvedModule]: 'loading' }));
      const request = readAccountModule(resolvedModule)
        .then(async ({ data }) => {
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
            throw new Error('Account load superseded');
          }
          if (resolvedModule.startsWith('vocabulary')) {
            await ensureVocabularyTeaching((data.vocabulary as Array<{ id: string }>) || [], options);
          }
          // Resolve the helper before merging. Persisting a prior merged snapshot
          // after an import could undo a concurrent draft or another module load.
          const vocabularyModule = resolvedModule.startsWith('vocabulary')
            ? await import('./fieldbookVocabulary') : undefined;
          await yieldForLargeData(data);
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
            throw new Error('Account load superseded');
          }
          const next = mergeAccountData(data, before);
          if (resolvedModule === 'productive') {
            await repairAssessments(next);
            if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
              throw new Error('Account load superseded');
            }
            const recovery = readDraftRecovery(owner);
            recoveryOfferVersions.current = recovery?.versions;
            const changed = recovery ? differentDrafts(recovery.drafts, next.drafts) : {};
            setRecoveryDrafts(Object.keys(changed).length ? changed : null);
          }
          if (vocabularyModule) {
            const corrected = vocabularyModule.resolveRegionalSpellingWrongWords(next);
            if (corrected.length) void persistNow(next, { collections: ['vocabularyStates'] });
          }
          setModuleStatus(status => ({ ...status, [resolvedModule]: 'ready' }));
          finishTiming();
          return next;
        })
        .catch(error => {
          finishTiming(true);
          if (moduleReads.current.get(resolvedModule) === request) moduleReads.current.delete(resolvedModule);
          if (alive.current && owner === accountId() && epoch === loadEpoch.current) {
            setModuleStatus(status => ({ ...status, [resolvedModule]: 'error' }));
          }
          throw error;
        });
      moduleReads.current.set(resolvedModule, request);
      return request;
    },
    [
      alive,
      ensureVocabularyTeaching,
      loadEpoch,
      mergeAccountData,
      persistNow,
      recoveryOfferVersions,
      repairAssessments,
      setRecoveryDrafts,
      stateRef,
    ],
  );

  const acceptPlanningRows = useCallback(
    <T extends PlanningRowsResult>(result: T) => {
      const current = stateRef.current;
      const known = new Set(current.plans.map(plan => plan.id));
      for (const plan of result.plans) {
        if (!known.has(plan.id)) acceptedPlanningRows.current.set(plan.id, structuredClone(plan));
      }
      const plans = [...new Map([...result.plans, ...current.plans].map(row => [row.id, row])).values()];
      rememberPlanningRows(result.rows);
      const next: StudyState = { ...current, plans };
      stateRef.current = next;
      setState(next);
      if (lastSaved.current) {
        lastSaved.current = {
          ...lastSaved.current,
          plans: [
            ...new Map([...result.plans, ...lastSaved.current.plans].map(row => [row.id, row])).values(),
          ],
        };
      }
      return {
        ...result,
        plans: result.plans.map(row => plans.find(plan => plan.id === row.id) ?? row),
      };
    },
    [acceptedPlanningRows, lastSaved, setState, stateRef],
  );

  const queuePlanningRead = useCallback(
    <T extends PlanningRowsResult>(read: () => Promise<T>): Promise<T> => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      const operation = saveQueue.current
        .catch(() => {})
        .then(async () => {
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
            throw new Error('Account load superseded');
          }
          const result = await read();
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
            throw new Error('Account load superseded');
          }
          return acceptPlanningRows(result);
        });
      saveQueue.current = operation.then(
        () => true,
        () => false,
      );
      return operation;
    },
    [acceptPlanningRows, alive, loadEpoch, saveQueue],
  );

  const loadPlanningHistoryPage = useCallback(
    (options?: PlanningHistoryOptions) =>
      queuePlanningRead(() => readPlanningHistoryPage(options)),
    [queuePlanningRead],
  );

  const ensurePlanningRows = useCallback(
    async (ids: string[]) => {
      await queuePlanningRead(() => loadPlanningRows(ids));
      return cloneCollections(stateRef.current, ['plans', 'settings', 'activePlanId']);
    },
    [queuePlanningRead, stateRef],
  );

  const ensureCompleteAccount = useCallback(async () => {
    await Promise.all(
      (['productive', 'vocabulary', 'receptive'] as const).map(module => ensureAccountModule(module)),
    );
    await queuePlanningRead(async () => {
      const complete = await readCompleteAccount();
      return { plans: complete?.plans || [], rows: (complete?.planningRows as { id: string; payload: unknown }[]) || [] };
    });
    return cloneCollections(stateRef.current, ['plans', 'settings', 'activePlanId']);
  }, [ensureAccountModule, queuePlanningRead, stateRef]);

  const ensureVocabularySession = useCallback(
    async (id: string): Promise<VocabularySessionRecord | null> => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      const current = stateRef.current.vocabularySessions?.find(row => row.id === id);
      if (current) return current;
      const row = await loadVocabularySession(id);
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
        throw new Error('Account load superseded');
      }
      if (row) {
        const next: StudyState = {
          ...stateRef.current,
          vocabularySessions: [
            ...(stateRef.current.vocabularySessions || []).filter(item => item.id !== id),
            row,
          ],
        };
        stateRef.current = next;
        setState(next);
      }
      return row;
    },
    [alive, loadEpoch, setState, stateRef],
  );

  const ensureQuestionBank = useCallback(
    (skill: string, force = false): Promise<QuestionBankRow[]> => {
      const resolvedSkill: 'writing' | 'speaking' = skill === 'speaking' ? 'speaking' : 'writing';
      const existing = !force ? bankReads.current.get(resolvedSkill) : undefined;
      if (existing) return existing;
      const owner = accountId();
      const epoch = loadEpoch.current;
      setBankStatus(status => ({
        ...status,
        [resolvedSkill]: status[resolvedSkill] === 'ready' ? 'ready' : 'loading',
      }));
      const request = readQuestionBank(resolvedSkill, { force })
        .then(rows => {
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
            throw new Error('Account load superseded');
          }
          const key = resolvedSkill === 'writing' ? 'questions' : 'speakingTopics';
          const retained = rows.map(row => {
            const previous =
              resolvedSkill === 'speaking'
                ? (stateRef.current.speakingTopics.find(topic => topic.id === row.id) as
                    | Record<string, unknown>
                    | undefined)
                : undefined;
            const samples = Object.fromEntries(
              (['samples', 'sampleAnswer', 'sampleNotes', 'part3Samples'] as const)
                .filter(field => previous?.[field] !== undefined)
                .map(field => [field, previous![field]]),
            );
            return { ...row, ...samples };
          });
          const next: StudyState =
            key === 'questions'
              ? { ...stateRef.current, questions: retained as WritingQuestion[] }
              : { ...stateRef.current, speakingTopics: retained as SpeakingTopic[] };
          stateRef.current = next;
          setState(next);
          if (resolvedSkill === 'writing' && rows.length) {
            setSelectedQuestionId(id =>
              rows.some(row => String(row.id) === String(id)) ? id : String(rows[0].id),
            );
          }
          if (resolvedSkill === 'speaking' && rows.length) {
            setSelectedTopicId(id =>
              rows.some(row => String(row.id) === String(id)) ? id : String(rows[0].id),
            );
          }
          setBankStatus(status => ({ ...status, [resolvedSkill]: 'ready' }));
          if (bankReads.current.get(resolvedSkill) === request) bankReads.current.delete(resolvedSkill);
          return rows;
        })
        .catch(error => {
          if (bankReads.current.get(resolvedSkill) === request) {
            bankReads.current.delete(resolvedSkill);
            if (alive.current && owner === accountId() && epoch === loadEpoch.current) {
              setBankStatus(status => ({
                ...status,
                [resolvedSkill]: status[resolvedSkill] === 'ready' ? 'ready' : 'error',
              }));
            }
          }
          throw error;
        });
      bankReads.current.set(resolvedSkill, request);
      return request;
    },
    [alive, loadEpoch, setSelectedQuestionId, setSelectedTopicId, setState, stateRef],
  );

  const ensureSpeakingSample = useCallback(
    async (topicId: string, options?: { force?: boolean }) => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      const sample = await readSpeakingSample(topicId, options);
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
        throw new Error('Account load superseded');
      }
      if (sample) {
        const next: StudyState = {
          ...stateRef.current,
          speakingTopics: stateRef.current.speakingTopics.map(topic =>
            String(topic.id) === String(topicId) ? { ...topic, ...sample, id: topic.id } : topic,
          ),
        };
        stateRef.current = next;
        setState(next);
      }
      return sample;
    },
    [alive, loadEpoch, setState, stateRef],
  );

  const refreshPlanningState = useCallback(() => {
    const owner = accountId();
    const epoch = loadEpoch.current;
    pendingAutomaticSave.current = null;
    const operation = saveQueue.current
      .catch(() => {})
      .then(async () => {
        if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
          throw new Error('Account load superseded');
        }
        const latest = await readPlanningState();
        if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
          throw new Error('Account load superseded');
        }
        planningStateRevision.current += 1;
        acceptedPlanningRows.current.clear();
        committedStudySettings.current = committedStudySettings.current.filter(row => row.owner !== owner);
        committedPlanChanges.current = committedPlanChanges.current.filter(row => row.owner !== owner);
        committedVocabularyPreferences.current = committedVocabularyPreferences.current.filter(
          row => row.owner !== owner,
        );
        const next: StudyState = { ...stateRef.current, ...latest };
        stateRef.current = next;
        setState(next);
        acknowledgeSaved(next, ['profile', 'plans']);
        setPlansRevision(value => value + 1);
        return latest;
      });
    saveQueue.current = operation.then(
      () => true,
      () => false,
    );
    return operation;
  }, [
    acceptedPlanningRows,
    acknowledgeSaved,
    alive,
    committedPlanChanges,
    committedStudySettings,
    committedVocabularyPreferences,
    loadEpoch,
    pendingAutomaticSave,
    planningStateRevision,
    saveQueue,
    setPlansRevision,
    setState,
    stateRef,
  ]);

  const loadVocabularyCatalog = useCallback(
    (
      bookId?: string,
      options: { unitId?: string; entryIds?: string[]; force?: boolean } = {},
    ): Promise<boolean> => {
      const key = JSON.stringify([bookId || 'metadata', options.unitId, [...(options.entryIds || [])].sort()]);
      if (options.force) vocabularyCatalogReads.current.delete(key);
      const existing = vocabularyCatalogReads.current.get(key);
      if (existing) return existing;
      const read = (async () => {
        const {
          VOCABULARY_CATALOG,
          loadReleasedVocabulary,
          loadReleasedVocabularyTeaching,
          VocabularyScopeUnavailableError,
          genericWordbook,
        } = await import('./fieldbookVocabulary');
        const merge = (listKey: VocabularyCatalogListKey, values: readonly Record<string, unknown>[]) =>
          mergeCatalogList(VOCABULARY_CATALOG, listKey, values, genericWordbook);
        const owner = accountId();
        const epoch = loadEpoch.current;
        let releasedCatalogue: Awaited<ReturnType<typeof loadReleasedVocabulary>> | undefined;
        try {
          releasedCatalogue = await requestTimeout(loadReleasedVocabulary({ bookId, ...options }));
        } catch {
          if (options.unitId || options.entryIds?.length) {
            try {
              const teaching = await loadReleasedVocabularyTeaching({
                bookId,
                ...options,
                allowMissingEntryIds: true,
              });
              if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
                throw new Error('Account load superseded');
              }
              merge('books', teaching.books);
              merge('units', teaching.units);
            } catch (error) {
              if (!(error instanceof VocabularyScopeUnavailableError)) throw error;
            }
          }
        }
        if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
          throw new Error('Account load superseded');
        }
        if (releasedCatalogue) {
          releasedCatalogue = normalizeVocabularyIdentities(releasedCatalogue);
          const completeBooks = new Set(
            releasedCatalogue.books.filter(book => book.contentStatus === 'complete').map(book => book.id),
          );
          const starterUnits = new Set(
            VOCABULARY_CATALOG.units
              .filter(unit => completeBooks.has(unit.bookId) && unit.kind === 'starter')
              .map(unit => unit.id),
          );
          VOCABULARY_CATALOG.memberships = VOCABULARY_CATALOG.memberships.filter(
            member => !starterUnits.has(member.unitId),
          );
          VOCABULARY_CATALOG.units = VOCABULARY_CATALOG.units.filter(
            unit => !(completeBooks.has(unit.bookId) && unit.kind === 'starter'),
          );
          merge('books', releasedCatalogue.books);
          // Metadata already includes group membership; expose accurate counts before a book is opened.
          merge('units', releasedCatalogue.units);
          merge('memberships', releasedCatalogue.memberships);
          if (bookId || options.entryIds?.length) {
            const memberships = releasedCatalogue.memberships.filter(row => row.bookId === bookId);
            merge('memberships', memberships);
            merge('entries', releasedCatalogue.entries as unknown as Record<string, unknown>[]);
            merge('units', releasedCatalogue.units.filter(row => row.bookId === bookId));
          }
        }
        if (!releasedCatalogue) {
          const scopes =
            options.unitId && options.entryIds?.length
              ? [
                  { ...options, entryIds: undefined },
                  { ...options, unitId: undefined },
                ]
              : [options];
          for (const scope of scopes) {
            let offset: number | null = 0;
            do {
              const result: Awaited<ReturnType<typeof readVocabularyCatalog>> = await requestTimeout(
                readVocabularyCatalog({ bookId, ...scope, offset, limit: 500 }),
              );
              if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
                throw new Error('Account load superseded');
              }
              merge('entries', result.entries);
              merge('books', result.books);
              merge('units', result.units);
              merge('memberships', result.memberships);
              offset = result.nextOffset;
            } while (offset !== null);
          }
          if (options.unitId) {
            const group = VOCABULARY_CATALOG.units.find(
              row => row.bookId === bookId && row.id === options.unitId,
            );
            if (!group) throw new Error('Vocabulary group is unavailable.');
            const members = VOCABULARY_CATALOG.memberships.filter(
              row => row.bookId === bookId && row.unitId === options.unitId,
            );
            const expected = group.entryIds || members.map(row => row.entryId);
            const entries = new Set(
              [...VOCABULARY_CATALOG.entries, ...stateRef.current.vocabulary].map(row => row.id),
            );
            if (
              expected.some(id => !entries.has(id) || !members.some(row => row.entryId === id)) ||
              members.length < Number(group.entryCount || group.totalSourceWords || 0)
            ) {
              throw new Error('Vocabulary group content is incomplete.');
            }
          }
        }
        setVocabularyCatalogRevision(revision => revision + 1);
        return true;
      })().catch(error => {
        vocabularyCatalogReads.current.delete(key);
        throw error;
      });
      vocabularyCatalogReads.current.set(key, read);
      return read;
    },
    [alive, loadEpoch, stateRef],
  );

  useEffect(() => {
    if (!booted) return;
    const owner = accountId();
    const epoch = loadEpoch.current;
    const stops = (['writing', 'speaking'] as const).map(skill =>
      subscribeQuestionBank(skill, snapshot => {
        if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return;
        if (snapshot.rows !== undefined) {
          const key = skill === 'writing' ? 'questions' : 'speakingTopics';
          const rows = snapshot.rows.map(row => {
            if (skill !== 'speaking') return row;
            const previous = stateRef.current.speakingTopics.find(topic => topic.id === row.id) as
              | Record<string, unknown>
              | undefined;
            const samples = Object.fromEntries(
              (['samples', 'sampleAnswer', 'sampleNotes', 'part3Samples'] as const)
                .filter(field => previous?.[field] !== undefined)
                .map(field => [field, previous![field]]),
            );
            return { ...row, ...samples };
          });
          const next: StudyState =
            key === 'questions'
              ? { ...stateRef.current, questions: rows as WritingQuestion[] }
              : { ...stateRef.current, speakingTopics: rows as SpeakingTopic[] };
          stateRef.current = next;
          setState(next);
          setBankStatus(status => ({ ...status, [skill]: 'ready' }));
        }
        setBankErrors(errors => ({
          ...errors,
          [skill]: snapshot.error ? 'Question bank could not be refreshed.' : '',
        }));
      }),
    );
    return () => stops.forEach(stop => stop());
  }, [alive, booted, loadEpoch, loadGeneration, setState, stateRef]);

  useEffect(() => {
    let cancelled = false;
    loadEpoch.current += 1;
    clearCommittedRefs();
    acceptedPlanningRows.current.clear();
    draftStatusesRef.current = {};
    setDraftStatuses({});
    setRecoveryDrafts(null);
    hydratedCollections.current.clear();
    moduleReads.current.clear();
    bankReads.current.clear();
    vocabularyCatalogReads.current.clear();
    vocabularyTeachingReads.current.clear();
    vocabularyTeachingIds.current.clear();
    vocabularyAllPrepared.current = false;
    setBooted(false);
    void (async () => {
      let draft: StudyState;
      setLoadError('');
      const finishTiming = timeOperation('workspace');
      const accountRoute = latestAccountLocation.current.pathname;
      const needsWritingBank = accountRoute.startsWith('/write') && accountRoute !== '/write/learn';
      const prefetchModules: AccountModule[] = isGuideRoute(accountRoute) ? [] :
        accountRoute === '/' ||
        accountRoute === '/today' ||
        accountRoute === '/planning' ||
        accountRoute.startsWith('/settings')
          ? ['planning', 'vocabularyCore']
          : accountRoute.startsWith('/vocabulary')
            ? [/^\/vocabulary\/(progress|import)(?:\/|$)/.test(accountRoute) ? 'vocabulary' : 'vocabularyCore']
            : /^\/(reading|listening)/.test(accountRoute)
              ? ['receptive']
              : needsWritingBank || accountRoute.startsWith('/speak')
                ? ['productive']
                : accountRoute.startsWith('/review')
                  ? ['productive', 'vocabulary']
                  : accountRoute === '/stories'
                    ? ['productive']
                    : accountRoute === '/progress'
                      ? ['productive', 'vocabulary', 'receptive']
                      : [];
      const prefetchBanks: ('writing' | 'speaking')[] = isGuideRoute(accountRoute) ? [] : needsWritingBank
        ? ['writing']
        : accountRoute.startsWith('/speak') || accountRoute === '/stories'
          ? ['speaking']
          : [];
      try {
        draft = await hydrateState({ modules: [], prefetchModules, prefetchBanks });
      } catch {
        finishTiming(true);
        if (!cancelled) setLoadError('Could not load your workspace. Check your connection and retry.');
        return;
      }
      if (cancelled) return;
      finishTiming();
      const statuses = getCollectionStatuses();
      if (statuses) {
        Object.entries(statuses).forEach(([key, status]) => {
          if (status === 'ready') hydratedCollections.current.add(key);
        });
      }
      const moduleReady = (module: AccountModule, keys: readonly string[]) =>
        !statuses ||
        (module === 'planning'
          ? Array.isArray(draft.planningEvidence)
          : keys.every(key => statuses[key as keyof typeof statuses] === 'ready') &&
            (module !== 'productive' || statuses.drafts === 'ready'));
      (Object.entries(ACCOUNT_MODULES) as [AccountModule, readonly string[]][]).forEach(([module, keys]) => {
        const ready = moduleReady(module, keys);
        if (ready) moduleReads.current.set(module, Promise.resolve(draft));
      });
      setModuleStatus(
        Object.fromEntries(
          (Object.entries(ACCOUNT_MODULES) as [AccountModule, readonly string[]][]).map(
            ([module, keys]) => [module, moduleReady(module, keys) ? 'ready' : 'unloaded'],
          ),
        ) as Record<AccountModule, string>,
      );
      setBankStatus({
        writing: draft.questions.length ? 'ready' : 'unloaded',
        speaking: draft.speakingTopics.length ? 'ready' : 'unloaded',
      });
      lastSaved.current = structuredClone(draft);
      const correctedSpellings =
        draft.vocabulary?.length || draft.vocabularyStates?.length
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
        if (correctedSpellings.length) void persistNow(draft, { collections: ['vocabularyStates'] });
        const params = new URLSearchParams(window.location.search);
        const filename = params.get('assessmentFile');
        if (filename && /^assessment-[A-Za-z0-9._-]+\.md$/.test(filename)) {
          const owner = accountId();
          const epoch = loadEpoch.current;
          const current = () => !cancelled && alive.current && owner === accountId() && loadEpoch.current === epoch;
          try {
            const response = await fetch(filename, { cache: 'no-store' });
            if (!response.ok) throw new Error('assessment');
            const text = await response.text();
            if (!current()) return;
            await ensureCompleteAccount();
            const { commitAssessment, feedbackRequest } = await import('./commitAssessment');
            if (!current()) return;
            const request = feedbackRequest(owner, epoch, text, filename);
            const result = await commitAssessment(stateRef, setState, queueSave, current, request);
            if (!current()) return;
            if (result.invalid) {
              toastRef.current(result.reason);
            } else if (!result.saved) {
              toastRef.current('Could not save imported feedback. Retry the import.');
            } else {
              history.replaceState({}, '', window.location.pathname);
              if (result.assessment) {
                navigateRef.current(`/review/${result.assessment.id}`);
                toastRef.current(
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
            if (current()) toastRef.current('Could not read the score file. Put the markdown in this folder.');
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    acceptedPlanningRows,
    alive,
    clearCommittedRefs,
    draftStatusesRef,
    ensureCompleteAccount,
    hydratedCollections,
    lastSaved,
    latestAccountLocation,
    loadEpoch,
    loadGeneration,
    persistNow,
    queueSave,
    recoveryOfferVersions,
    repairAssessments,
    setBooted,
    setDraftStatuses,
    setLoadError,
    setPlansRevision,
    setRecoveryDrafts,
    setSelectedQuestionId,
    setSelectedTopicId,
    setState,
    stateRef,
  ]);

  return {
    moduleStatus,
    bankStatus,
    bankErrors,
    vocabularyCatalogRevision,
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
  };
}

export type FieldbookModules = ReturnType<typeof useFieldbookModules>;
