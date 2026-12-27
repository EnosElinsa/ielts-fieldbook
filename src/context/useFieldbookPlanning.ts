import type { createScheduleCandidateReader } from '../domain/vocabulary/planning';
import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { Location, NavigateFunction } from 'react-router-dom';
import { sectionQuestionCount, sectionQuestionsComplete } from '../domain/exam/integrity';
import {
  bindSpeakingPlan,
  selectSpeakingTopic,
  selectWritingQuestion,
  startPlan as domainStartPlan,
  type StudyPlan,
} from '../domain/plans';
import type { PlanningPreferences } from '../domain/planningPreferences';
import { normalizeDraft, type SpeakingTopic, type StudySettings, type StudyState } from '../domain/state';
import { dateKey } from '../domain/utils';
import { isVocabularySessionSelection } from '../domain/vocabulary/selectionGuard';
import { normalizeVocabularyPreferences, type VocabularyPreferences } from '../domain/vocabulary/preferences';
import type { ReviewScope } from '../domain/vocabulary/reviewPlanning';
import { vocabularyForwardState } from '../features/vocabulary/VocabularyRouteLink';
import { rememberVocabularyPosition, safeVocabularyReturn } from '../features/vocabulary/vocabularyNavigation';
import { cloneCollections } from '../lib/cloneCollections';
import { safeExamReturn, withExamReturn } from '../lib/examNavigation';
import type {
  BacklogPreview,
  ScheduleChange,
  StudyPlanMutationAction,
} from '../lib/planTemplates';
import { isListeningCheckPlan, receptivePlanPath } from '../lib/receptivePlans';
import { studySourceUrl } from '../lib/studyNavigation';
import { getCollectionStatuses, saveState } from '../storage';
import { ACCOUNT_MODULES, type AccountCollection } from '../storage/accountModules';
import { loadExamCatalog, loadExamSections } from '../storage/examCatalog';
import { accountId } from '../storage/remote';
import { readBoundPlanningEvidence } from '../storage/remoteHydration';
import { FALLBACK_QUESTIONS } from './useFieldbookModules';
import {
  inferredDeskMode,
  planMatchesSkill,
  type FieldbookDraftsAndAttempts,
} from './useFieldbookDraftsAndAttempts';
import {
  classifyError,
  planningSettingsKey,
  type CommittedStudySetting,
  type FieldbookPersistence,
  type SaveErrorCode,
  type SaveErrorDetail,
  type SaveQueueOptions,
} from './useFieldbookPersistence';

export type VocabPlanUiBridge = {
  setVocabularyDueOnly: Dispatch<SetStateAction<boolean>>;
  setVocabularyDueAtVisit: Dispatch<SetStateAction<number>>;
};

export type UseFieldbookPlanningDeps = {
  state: StudyState;
  setState: Dispatch<SetStateAction<StudyState>>;
  stateRef: MutableRefObject<StudyState>;
  loadEpoch: MutableRefObject<number>;
  alive: MutableRefObject<boolean>;
  completingAttempt: MutableRefObject<boolean>;
  latestAccountLocation: MutableRefObject<Location>;
  navigate: NavigateFunction;
  toast: (message: string) => void;
  plansRevision: number;
  setPlansRevision: Dispatch<SetStateAction<number>>;
  bankStatus: Record<'writing' | 'speaking', string>;
  ensureAccountModule: (
    module: string,
    options?: { entryIds?: string[]; force?: boolean },
  ) => Promise<StudyState>;
  ensureQuestionBank: (skill: string, force?: boolean) => Promise<Array<{ id: string; [key: string]: unknown }>>;
  loadVocabularyCatalog: (
    bookId?: string,
    options?: { unitId?: string; entryIds?: string[]; force?: boolean },
  ) => Promise<boolean>;
  persistence: Pick<
    FieldbookPersistence,
    | 'saveQueue'
    | 'pendingAutomaticSave'
    | 'saveGeneration'
    | 'nextEnqueueSeq'
    | 'beginSaveOp'
    | 'endSaveOp'
    | 'setSaveStatus'
    | 'setSaveFailed'
    | 'readySaveCollections'
    | 'acknowledgeSaved'
    | 'saveFeedback'
    | 'applyCommittedPlans'
    | 'applyCommittedVocabulary'
    | 'committedPlanChanges'
    | 'committedStudySettings'
    | 'committedVocabularyPreferences'
    | 'persist'
    | 'persistNow'
    | 'scheduleDraftPersist'
  >;
  draftsAndAttempts: Pick<
    FieldbookDraftsAndAttempts,
    | 'chooseQuestion'
    | 'startSpeakingPractice'
    | 'setWritingDraft'
    | 'setSpeakingDraft'
    | 'setActiveDeskMode'
    | 'setQuestionIndex'
  >;
  vocabUiRef: MutableRefObject<VocabPlanUiBridge | null>;
};

export function useFieldbookPlanning({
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
  bankStatus,
  ensureAccountModule,
  ensureQuestionBank,
  loadVocabularyCatalog,
  persistence,
  draftsAndAttempts,
  vocabUiRef,
}: UseFieldbookPlanningDeps) {
  const {
    saveQueue,
    pendingAutomaticSave,
    saveGeneration,
    nextEnqueueSeq,
    beginSaveOp,
    endSaveOp,
    setSaveStatus,
    setSaveFailed,
    readySaveCollections,
    acknowledgeSaved,
    saveFeedback,
    applyCommittedPlans,
    applyCommittedVocabulary,
    committedPlanChanges,
    committedStudySettings,
    committedVocabularyPreferences,
    persist,
    persistNow,
    scheduleDraftPersist,
  } = persistence;

  const {
    chooseQuestion,
    startSpeakingPractice,
    setWritingDraft,
    setSpeakingDraft,
    setActiveDeskMode,
    setQuestionIndex,
  } = draftsAndAttempts;

  const [studySettingsError, setStudySettingsError] = useState('');
  const studySettingsErrorRef = useRef('');
  const studySettingsErrorCodeRef = useRef<SaveErrorCode | null>(null);
  const planningErrorCodeRef = useRef<SaveErrorCode | null>(null);

  const activeSkill = ['writing', 'speaking', 'reading', 'listening'].includes(state.settings.activeSkill)
    ? state.settings.activeSkill
    : 'writing';

  const setSkill = useCallback(
    (skill: string, path?: string | false) => {
      if (!['writing', 'speaking', 'reading', 'listening'].includes(skill)) return;
      void persist(
        draft => {
          draft.settings.activeSkill = skill;
        },
        { collections: ['profile'] },
      );
      if (typeof path === 'string' && path) navigate(path);
    },
    [navigate, persist],
  );

  const mutatePlans = useCallback(
    (
      mutate: (draft: StudyState, before: StudyPlan[]) => void | Promise<void>,
      options?: Omit<SaveQueueOptions, 'collections' | 'submittedDraftId'>,
      readOnlyEvidence = false,
    ): Promise<boolean> => {
      if (completingAttempt.current) return Promise.resolve(false);
      const owner = accountId();
      const epoch = loadEpoch.current;
      const generation = ++saveGeneration.current;
      const opSeq = beginSaveOp();
      planningErrorCodeRef.current = null;
      pendingAutomaticSave.current = null;
      setSaveStatus('saving');
      const operation = saveQueue.current
        .catch(() => {})
        .then(async (): Promise<boolean> => {
          try {
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            const statuses = getCollectionStatuses();
            if (statuses && (statuses.plans !== 'ready' || statuses.profile !== 'ready')) {
              throw new Error('Your plan is still loading. Retry shortly.');
            }
            let current: StudyState;
            let before: StudyPlan[];
            let beforeActivePlanId: string | null;
            let beforeActiveSkill: string;
            let source: StudyState;
            do {
              source = stateRef.current;
              current = cloneCollections(source, ['plans', 'activePlanId', 'settings']);
              if (readOnlyEvidence) applyCommittedPlans(current, owner);
              else applyCommittedVocabulary(current, owner);
              before = structuredClone(current.plans);
              beforeActivePlanId = current.activePlanId;
              beforeActiveSkill = current.settings.activeSkill;
              await mutate(current, before);
              if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
              // Evidence can change while a browser-friendly scan yields. Rebase before saving its proposals.
            } while (readOnlyEvidence && source !== stateRef.current);
            if (
              JSON.stringify(before) === JSON.stringify(current.plans) &&
              beforeActivePlanId === current.activePlanId &&
              beforeActiveSkill === current.settings.activeSkill
            ) {
              if (generation === saveGeneration.current) setSaveStatus('saved');
              planningErrorCodeRef.current = null;
              return true;
            }
            const change = {
              owner,
              epoch,
              before,
              after: structuredClone(current.plans),
              beforeActivePlanId,
              afterActivePlanId: current.activePlanId,
              beforeActiveSkill,
              afterActiveSkill: current.settings.activeSkill,
              commitSeq: nextEnqueueSeq.current,
            };
            const collections = readySaveCollections()?.filter(
              (key): key is AccountCollection => key === 'profile' || key === 'plans',
            );
            let saved = false;
            let capturedDetail: SaveErrorDetail | null = null;
            let capturedMessage = '';
            const emitFeedback = saveFeedback(options);
            const reportFeedback = (message: string) => {
              capturedMessage = message;
              emitFeedback(message);
            };
            try {
              saved = await saveState(current, reportFeedback, {
                collections,
                onErrorDetail: detail => {
                  capturedDetail = detail;
                  options?.onErrorDetail?.(detail);
                },
              });
            } catch (error) {
              saved = false;
              capturedDetail = classifyError(error);
            }
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            if (!saved) {
              const resolved =
                (capturedDetail as SaveErrorDetail | null) ||
                classifyError({ message: capturedMessage });
              planningErrorCodeRef.current = resolved.code;
              if (!capturedDetail) options?.onErrorDetail?.(resolved);
            } else {
              planningErrorCodeRef.current = null;
            }
            if (generation === saveGeneration.current) {
              setSaveFailed(!saved && !options?.onError);
              setSaveStatus(saved ? 'saved' : 'failed');
            }
            if (saved) {
              change.commitSeq = nextEnqueueSeq.current;
              committedPlanChanges.current.push(change);
              const next = cloneCollections(stateRef.current, ['plans', 'activePlanId', 'settings']);
              if (readOnlyEvidence) applyCommittedPlans(next, owner);
              else applyCommittedVocabulary(next, owner);
              stateRef.current = next;
              setState(next);
              acknowledgeSaved(current, collections);
              setPlansRevision(value => value + 1);
            }
            return saved;
          } finally {
            endSaveOp(opSeq);
          }
        })
        .catch(error => {
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
          planningErrorCodeRef.current = classifyError(error).code;
          if (
            alive.current &&
            accountId() === owner &&
            epoch === loadEpoch.current &&
            generation === saveGeneration.current
          ) {
            setSaveStatus('failed');
            setSaveFailed(!options?.onError);
          }
          throw error;
        });
      saveQueue.current = operation;
      return operation;
    },
    [
      acknowledgeSaved,
      alive,
      applyCommittedPlans,
      applyCommittedVocabulary,
      beginSaveOp,
      committedPlanChanges,
      completingAttempt,
      endSaveOp,
      loadEpoch,
      nextEnqueueSeq,
      pendingAutomaticSave,
      readySaveCollections,
      saveFeedback,
      saveGeneration,
      saveQueue,
      setPlansRevision,
      setSaveFailed,
      setSaveStatus,
      setState,
      stateRef,
    ],
  );

  const bindCurrentPlanTargets = useCallback(
    async (draft: StudyState, planIds?: Set<string>) => {
      if (draft.wordbookEnrollments?.length) await loadVocabularyCatalog();
      const { bindStudyPlanTargets } = await import('../lib/planTargets');
      await bindStudyPlanTargets(
        draft,
        {
          bank: ensureQuestionBank,
          catalog: loadExamCatalog,
          section: loadExamSections,
          vocabulary: async (bookId, unitId) => {
            await loadVocabularyCatalog(bookId, { unitId });
            draft.vocabulary = stateRef.current.vocabulary;
          },
        },
        { planIds },
      );
    },
    [ensureQuestionBank, loadVocabularyCatalog, stateRef],
  );

  const scheduleReader = useRef<{
    owner: string | null; epoch: number; read: ReturnType<typeof createScheduleCandidateReader>;
  } | undefined>(undefined);

  const refreshUnifiedPlans = useCallback(
    async (
      options?: Omit<SaveQueueOptions, 'collections' | 'submittedDraftId'> & {
        onChanges?: (changes: ScheduleChange[]) => void;
      },
    ) => {
      const owner = accountId(), epoch = loadEpoch.current;
      const current = () => alive.current && accountId() === owner && loadEpoch.current === epoch;
      try {
        await Promise.all(
          (['planning', 'vocabularyCore'] as const).map(module =>
            ensureAccountModule(module, { entryIds: [] }),
          ),
        );
        if (!current()) return false;
        if (stateRef.current.wordbookEnrollments?.length) await loadVocabularyCatalog();
      } catch (error) {
        if (!current()) return false;
        planningErrorCodeRef.current = classifyError(error).code;
        throw error;
      }
      const { ensureUnifiedPlansAsync, describeScheduleChanges } = await import(
        '../lib/planTemplates'
      );
      const { createScheduleCandidateReader } = await import('../domain/vocabulary/planning');
      if (!current()) return false;
      let changes: ScheduleChange[] = [];
      let evidence: Awaited<ReturnType<typeof readBoundPlanningEvidence>>;
      let evidenceKey: string | undefined;
      const saved = await mutatePlans(
        async (draft, before) => {
          if (!scheduleReader.current || scheduleReader.current.owner !== owner || scheduleReader.current.epoch !== epoch) {
            scheduleReader.current = { owner, epoch, read: createScheduleCandidateReader() };
          }
          // A concurrent draft edit can restart this scan. Reuse the projection
          // only within this queued operation and only for identical tasks.
          const key = JSON.stringify(before.filter(plan => plan.status === 'in_progress'));
          if (key !== evidenceKey) {
            evidence = await readBoundPlanningEvidence(draft.plans);
            evidenceKey = key;
          }
          if (!current()) return;
          await ensureUnifiedPlansAsync(draft, new Date(), scheduleReader.current.read, evidence);
          changes = describeScheduleChanges(before, draft.plans).filter(
            change =>
              change.changeType !== 'unchanged' &&
              (change.changeType !== 'updated' ||
                change.from !== change.to ||
                change.status !== change.previousStatus ||
                change.fromMinutes !== change.toMinutes ||
                change.requirementsChanged),
          );
          // Resolve source material when a task starts; the overview needs no passage,
          // question-bank or audio requests and must not hold the save queue on them.
        },
        options,
        true,
      );
      if (saved && changes.length) options?.onChanges?.(changes);
      return saved;
    },
    [alive, ensureAccountModule, loadEpoch, loadVocabularyCatalog, mutatePlans, stateRef],
  );

  const changePlan = useCallback(
    (
      planId: string | null,
      action: StudyPlanMutationAction,
      options?: Omit<SaveQueueOptions, 'collections' | 'submittedDraftId'>,
    ) =>
      mutatePlans(async draft => {
        const { mutateStudyPlan } = await import('../lib/planTemplates');
        mutateStudyPlan(draft, planId as string, action);
        if (['replace', 'add', 'duplicate', 'resize'].includes(action.type)) {
          await bindCurrentPlanTargets(draft);
        }
      }, options),
    [bindCurrentPlanTargets, mutatePlans],
  );

  const saveBacklogPreview = useCallback(
    (
      preview: BacklogPreview,
      options?: Omit<SaveQueueOptions, 'collections' | 'submittedDraftId'>,
    ) =>
      mutatePlans(async draft => {
        const { applyBacklogPreview } = await import('../lib/planTemplates');
        const evidence = preview.action.type === 'replan' ? await readBoundPlanningEvidence(draft.plans) : undefined;
        applyBacklogPreview(draft, preview, new Date(), evidence);
      }, options),
    [mutatePlans],
  );

  const legacyStartPlan = useCallback(
    (planId: string) => {
      const draft = stateRef.current;
      const plan = draft.plans.find(item => item.id === planId);
      if (!plan) return;
      const attachPlan = (questionId: string | undefined, skill: 'writing' | 'speaking') => {
        if (!questionId) return;
        const existing = normalizeDraft(stateRef.current.drafts[questionId]);
        const extra = {
          practiceMode: inferredDeskMode(plan) || 'full',
          targetErrorIds: [...new Set([...(existing.targetErrorIds || []), ...(plan.targetErrorIds || [])])],
        };
        if (skill === 'speaking') setSpeakingDraft(questionId, extra);
        else setWritingDraft(questionId, existing.text, extra);
        void persistNow();
      };
      if (plan.status === 'completed') {
        const skill = String(plan.kind).startsWith('reading')
          ? 'reading'
          : String(plan.kind).startsWith('listening')
            ? 'listening'
            : null;
        if (skill && plan.linkedSessionId) {
          navigate(
            plan.kind === 'listening-intensive'
              ? receptivePlanPath(plan, skill)
              : `/${skill}/review/${plan.linkedSessionId}`,
          );
        } else {
          navigate(skill ? `/review?skill=${skill}` : '/review');
        }
        return;
      }
      if (/^(reading|listening)-/.test(String(plan.kind))) {
        const skill = String(plan.kind).startsWith('reading') ? 'reading' : 'listening';
        domainStartPlan(draft, planId);
        draft.settings.activeSkill = skill;
        void persistNow(draft);
        setActiveDeskMode(inferredDeskMode(plan));
        navigate(receptivePlanPath(plan, skill));
        return;
      }
      domainStartPlan(draft, planId);
      void persistNow(draft);
      setActiveDeskMode(inferredDeskMode(plan));
      if (
        plan.deskMode === 'timed' ||
        inferredDeskMode(plan) === 'timed' ||
        plan.kind === 'writing-mock' ||
        plan.kind === 'speaking-mock'
      ) {
        toast('Use the exam time. Start the timer.');
      }
      if (plan.kind === 'review') {
        navigate('/review');
        return;
      }
      if (plan.kind === 'vocabulary') {
        vocabUiRef.current?.setVocabularyDueOnly(true);
        void import('./fieldbookVocabulary').then(({ dueVocabulary }) => {
          vocabUiRef.current?.setVocabularyDueAtVisit(dueVocabulary(draft).length);
        });
        navigate('/vocabulary/review');
        return;
      }
      if (plan.kind === 'stories') {
        draft.settings.activeSkill = 'speaking';
        void persistNow(draft);
        const storyId = typeof plan.storyId === 'string' ? plan.storyId : undefined;
        if (storyId && plan.questionId) {
          startSpeakingPractice(plan.questionId, '2', storyId);
          return;
        }
        navigate('/stories');
        return;
      }
      if (plan.kind === 'speaking-mock') {
        draft.settings.activeSkill = 'speaking';
        void persistNow(draft);
        const stage = plan.stage || 'p1';
        const part = stage === 'p1' ? '1' : stage === 'p3' ? '3' : '2';
        const topic = plan.questionId
          ? (draft.speakingTopics || []).find(item => String(item.id) === String(plan.questionId))
          : selectSpeakingTopic(draft, part === '3' ? '2' : part, draft.speakingTopics);
        if (topic && !plan.questionId) {
          plan.questionId = String(topic.id);
          void persistNow(draft);
        }
        startSpeakingPractice(topic ? String(topic.id) : null, part);
        attachPlan(topic ? String(topic.id) : undefined, 'speaking');
        return;
      }
      if (String(plan.kind).startsWith('speaking')) {
        const part = plan.kind === 'speaking-p1' ? '1' : plan.kind === 'speaking-p3' ? '3' : '2';
        draft.settings.activeSkill = 'speaking';
        void persistNow(draft);
        const topic = plan.questionId
          ? (draft.speakingTopics || []).find(item => String(item.id) === String(plan.questionId))
          : selectSpeakingTopic(draft, part, draft.speakingTopics);
        startSpeakingPractice(topic ? String(topic.id) : null, part);
        attachPlan(topic ? String(topic.id) : undefined, 'speaking');
        return;
      }
      draft.settings.activeSkill = 'writing';
      void persistNow(draft);
      let wantedKind = plan.kind;
      if (plan.kind === 'writing-mock') {
        setActiveDeskMode('timed');
        wantedKind = (plan.stage || 'task1') === 'task2' ? '2' : '1';
      }
      const picked =
        plan.questionId && plan.kind !== 'writing-mock'
          ? draft.questions.find(q => String(q.id) === String(plan.questionId))
          : selectWritingQuestion(draft, wantedKind, draft.questions);
      const resolvedId = String((picked || draft.questions[0] || FALLBACK_QUESTIONS[0]).id);
      chooseQuestion(resolvedId, { planned: true });
      attachPlan(resolvedId, 'writing');
    },
    [
      chooseQuestion,
      navigate,
      persistNow,
      setActiveDeskMode,
      setSpeakingDraft,
      setWritingDraft,
      startSpeakingPractice,
      stateRef,
      toast,
      vocabUiRef,
    ],
  );

  const startPlan = useCallback(
    async (
      planId: string,
      options: Omit<SaveQueueOptions, 'collections' | 'submittedDraftId'> & { force?: boolean } = {},
    ) => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      const accountLocation = latestAccountLocation.current;
      const taskSource = ['/planning', '/today', '/'].includes(accountLocation.pathname);
      const sourceHash = taskSource ? `#task-${planId}` : accountLocation.hash;
      const sourceUrl = safeVocabularyReturn(studySourceUrl(accountLocation, sourceHash), '/vocabulary');
      const sourceAddress = new URL(sourceUrl, 'https://fieldbook.local');
      const returnState = vocabularyForwardState({
        ...accountLocation,
        search: sourceAddress.search,
        hash: sourceAddress.hash,
      });
      const historyState = (window.history.state || null) as { idx?: number; key?: string } | null;
      const sourceHistoryIndex = historyState?.idx;
      const sourceHistoryKey = historyState?.key;
      // A delayed start may finish after the learner leaves. Keep its saved progress,
      // but do not open a desk or change drafts on an intervening browser entry.
      const stillOnSource = () => {
        const currentHistory = (window.history.state || null) as { idx?: number; key?: string } | null;
        return alive.current && accountId() === owner && loadEpoch.current === epoch &&
          latestAccountLocation.current.key === accountLocation.key &&
          currentHistory?.idx === sourceHistoryIndex && currentHistory?.key === sourceHistoryKey;
      };
      const openVocabularyTask = (path: string) => {
        // Back pops this owned source entry. Replace its hash before pushing practice,
        // so successful completion can still render the exact historical task.
        if (
          taskSource &&
          sourceUrl !== accountLocation.pathname + accountLocation.search + accountLocation.hash
        ) {
          navigate(sourceUrl, { replace: true, state: accountLocation.state });
        }
        navigate(path, { state: returnState });
      };
      rememberVocabularyPosition(sourceUrl, `task-${planId}`);
      rememberVocabularyPosition(
        accountLocation.pathname + accountLocation.search + accountLocation.hash,
        `task-${planId}`,
      );
      let noLongerDue = false;
      let dynamicReviewCapacity: number | undefined;
      const plan = structuredClone(stateRef.current.plans.find(row => row.id === planId));
      if (!plan) throw new Error('Task is unavailable. Reload your plan.');
      const { upcomingReviewTime } = await import('../lib/planTemplates');
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
      const available = upcomingReviewTime(plan);
      if (available) {
        throw new Error(
          `This review is expected from ${available.toLocaleString('en-GB', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })}. It remains on your plan.`,
        );
      }
      const skill =
        plan.skill ||
        (String(plan.kind).startsWith('reading')
          ? 'reading'
          : String(plan.kind).startsWith('listening')
            ? 'listening'
            : String(plan.kind).startsWith('speaking') || plan.kind === 'stories'
              ? 'speaking'
              : plan.kind === 'vocabulary'
                ? 'vocabulary'
                : 'writing');
      const openExamTask = (path: string) => {
        const origin = safeExamReturn(studySourceUrl(accountLocation, sourceHash), `/${skill}`);
        const destination = new URL(withExamReturn(path, origin), 'https://fieldbook.local');
        destination.searchParams.set('planId', planId);
        if (
          taskSource &&
          origin !== accountLocation.pathname + accountLocation.search + accountLocation.hash
        ) {
          navigate(origin, { replace: true, state: accountLocation.state });
        }
        navigate(destination.pathname + destination.search + destination.hash, {
          state: { examReturn: { owner, url: origin, sourceUrl: origin, index: sourceHistoryIndex } },
        });
      };
      if (plan.status === 'skipped') throw new Error('Restore this task before starting it.');
      if (plan.status === 'completed') {
        if (!stillOnSource()) return true;
        if (plan.kind === 'vocabulary' && plan.linkedSessionId) {
          openVocabularyTask(
            `/vocabulary/history/${encodeURIComponent(plan.linkedSessionId)}?${new URLSearchParams({
              returnTo: sourceUrl,
            })}`,
          );
        } else if ((skill === 'reading' || skill === 'listening') && plan.linkedSessionId) {
          openExamTask(
            plan.kind === 'listening-intensive'
              ? receptivePlanPath(plan, skill)
              : `/${skill}/review/${encodeURIComponent(plan.linkedSessionId)}`,
          );
        } else if (skill === 'writing' || skill === 'speaking') {
          navigate(`/review?${new URLSearchParams({ skill, completedPlan: planId })}`);
        } else {
          legacyStartPlan(planId);
        }
        return true;
      }
      if (plan.kind === 'stories') {
        await Promise.all([
          ensureAccountModule('productive'),
          ensureQuestionBank('speaking', Boolean(options.force)),
        ]);
        if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
        if (!stillOnSource()) return false;
        if (!stateRef.current.stories.length) {
          navigate('/stories');
          return true;
        }
        legacyStartPlan(planId);
        return true;
      }
      const initial = JSON.stringify(plan);
      await ensureAccountModule(
        skill === 'vocabulary'
          ? 'vocabularyCore'
          : skill === 'reading' || skill === 'listening'
            ? 'receptive'
            : 'productive',
      );
      let target: StudyPlan['target'] = plan.target;
      if (skill === 'writing' || skill === 'speaking') {
        if (plan.kind === 'review') {
          const errorTarget =
            target?.type === 'error-review'
              ? target
              : { type: 'error-review' as const, errorIds: plan.targetErrorIds || [] };
          target = errorTarget;
          if (
            !errorTarget.errorIds?.length ||
            errorTarget.errorIds.some(id => !stateRef.current.errors.some(error => error.id === id))
          ) {
            throw new Error('The selected review is unavailable. Replace the task or retry.');
          }
        } else {
          const bank = await ensureQuestionBank(skill, Boolean(options.force));
          if (
            plan.kind === 'writing-mock' &&
            (!bank.some(question => String(question.type) === '1') ||
              !bank.some(question => String(question.type) === '2'))
          ) {
            throw new Error('Both writing mock questions must be available. Retry loading the bank.');
          }
          if (
            plan.kind === 'speaking-mock' &&
            (!bank.some(topic => String(topic.part) === '1' && !topic.incomplete) ||
              !bank.some(topic => String(topic.part) === '2' && !topic.incomplete))
          ) {
            throw new Error('Both speaking mock topics must be available. Retry loading the bank.');
          }
          const stagePart =
            plan.kind === 'speaking-mock'
              ? plan.stage === 'p3'
                ? '3'
                : plan.stage === 'p2'
                  ? '2'
                  : '1'
              : plan.kind.slice(-1);
          const kind = plan.kind === 'writing-mock' ? (plan.stage === 'task2' ? '2' : '1') : plan.kind;
          const wanted = (target?.type === 'question' ? target.questionId : null) || plan.questionId;
          const topicPart = stagePart === '3' ? '2' : stagePart;
          const candidates = bank
            .filter(row =>
              skill === 'writing'
                ? String(row.type) === kind
                : String(row.part) === topicPart && !row.incomplete,
            )
            .slice()
            .sort((a, b) => String(a.id).localeCompare(String(b.id)));
          const question = wanted
            ? bank.find(row => String(row.id) === String(wanted))
            : candidates[0];
          if (!question) throw new Error('The selected question is unavailable. Retry loading its bank.');
          target = {
            ...(target?.type === 'question' ? target : {}),
            type: 'question',
            skill,
            questionId: String(question.id),
            mode: inferredDeskMode(plan),
            ...(skill === 'speaking' ? { part: stagePart } : {}),
          };
          if (skill === 'speaking') {
            const bound = { ...plan, target };
            bindSpeakingPlan(
              bound,
              question as Partial<SpeakingTopic>,
              stagePart,
              plan.targetPrompt,
              bank as Partial<SpeakingTopic>[],
            );
            target = bound.target;
            if (bound.speakingGroups) plan.speakingGroups = bound.speakingGroups;
          }
          plan.questionId = String(question.id);
        }
      } else if (skill === 'vocabulary') {
        if (target?.type !== 'vocabulary') {
          throw new Error('Replace this old vocabulary task to bind a learning batch.');
        }
        const vocab = await import('./fieldbookVocabulary');
        if (target.mode === 'learning-batch') {
          const resolvedFromBook = !target.unitId;
          if (!target.unitId) {
            await loadVocabularyCatalog();
            const learningTarget = target;
            const groups = vocab.VOCABULARY_CATALOG.units
              .filter(unit => unit.bookId === learningTarget.bookId && unit.kind !== 'chapter')
              .slice()
              .sort((a, b) => (a.order || 0) - (b.order || 0) || String(a.id).localeCompare(String(b.id)));
            const savedArchived = new Set(
              (stateRef.current.vocabulary || [])
                .filter(entry => entry.tags?.includes('archived'))
                .map(entry => entry.id),
            );
            let localIndex =
              (target as { batchOrdinal?: number }).batchOrdinal ?? target.batchIndex ?? 0;
            let group: (typeof groups)[number] | undefined;
            for (const candidate of groups) {
              let count: number | null = null;
              const candidateArchived = new Set(candidate.archivedEntryIds || []);
              if (Array.isArray(candidate.entryIds) && candidate.entryIds.length > 0) {
                count = candidate.entryIds.filter(
                  id => !candidateArchived.has(id) && !savedArchived.has(id),
                ).length;
              } else if (candidate.entryCount != null || candidate.totalSourceWords != null) {
                count = Math.max(
                  0,
                  Number(candidate.entryCount ?? candidate.totalSourceWords ?? 0) -
                    candidateArchived.size,
                );
              }
              if (count === null) {
                await loadVocabularyCatalog(target.bookId, { unitId: candidate.id });
                const source = vocab.vocabularyLearningSource(
                  stateRef.current,
                  target.bookId || '',
                  candidate.id,
                );
                if (!source.complete) {
                  throw new Error('The wordbook group is unavailable. Retry loading it.');
                }
                count = source.count;
              }
              const total = Math.ceil(count / (target.batchSize || 10));
              if (localIndex < total) {
                group = candidate;
                break;
              }
              localIndex -= total;
            }
            if (!group) throw new Error('The wordbook group is unavailable. Retry loading it.');
            target = { ...target, unitId: group.id, batchIndex: localIndex };
          }
          await loadVocabularyCatalog(target.bookId, { unitId: target.unitId });
          if (
            resolvedFromBook &&
            !vocab.vocabularyLearningSource(stateRef.current, target.bookId || '', target.unitId || '')
              .complete
          ) {
            throw new Error('The wordbook group is unavailable. Retry loading it.');
          }
          let exact = target.cards?.length ? target.cards : undefined;
          if (!exact && target.selectionPolicy === 'exact') {
            const source = vocab.vocabularyLearningSource(
              stateRef.current,
              target.bookId || '',
              target.unitId || '',
            );
            if (!target.entryIds?.length || !source.complete) {
              throw new Error('The selected words are unavailable. Retry loading this group.');
            }
            exact = target.entryIds.map(entryId => {
              const entry = source.entries.find(row => row.id === entryId);
              if (!entry?.senses[0]?.id) {
                throw new Error('A selected word is unavailable. Retry loading this group.');
              }
              return { entryId, senseId: entry.senses[0].id };
            });
          }
          let batch: ReturnType<typeof vocab.buildLearningBatch> | undefined;
          try {
            const candidate = vocab.buildLearningBatch(
              stateRef.current,
              target.bookId || '',
              target.unitId || '',
              target.batchIndex || 0,
              target.batchSize || 10,
              target.assessmentMode as Parameters<typeof vocab.buildLearningBatch>[5],
              exact,
            );
            if (target.cards?.length && target.assessmentMode && candidate.mode !== target.assessmentMode) {
              throw new Error(
                'The saved assessment mode is unavailable for this batch. Retry loading the group or replace the task.',
              );
            }
            batch = candidate;
          } catch (error) {
            // The learning page can preview a verified replacement while the saved task still owns the original targets.
            if (!vocab.previewLearningPlanMeaningUpdate(stateRef.current, { ...plan, target })) throw error;
          }
          if (batch) {
            if (!batch.cards.length) {
              throw new Error('The selected word batch is unavailable. Replace the task or retry.');
            }
            const refs = batch.cards.map(({ entryId, senseId }) => ({ entryId, senseId }));
            if (target.cards?.length && JSON.stringify(target.cards) !== JSON.stringify(refs)) {
              throw new Error('This word batch has changed. Replace the task or retry.');
            }
            const { bookId, unitId, batchIndex, batchSize } = batch.selection;
            target = {
              ...target,
              bookId,
              unitId,
              batchIndex,
              batchSize,
              type: 'vocabulary',
              mode: 'learning-batch',
              assessmentMode: batch.mode,
              cards: refs,
            };
          }
        } else {
          if (target.binding === 'dynamic' || (!target.binding && !target.cards?.length)) {
            if (!vocab.isAssessedReviewMode(target.assessmentMode)) {
              throw new Error('Choose an assessed recall mode.');
            }
            const ids = stateRef.current.vocabulary
              .filter(entry => !entry.tags.includes('archived'))
              .map(entry => entry.id);
            await loadVocabularyCatalog(undefined, { entryIds: ids, force: Boolean(options.force) });
            const capacity = Math.floor(
              Number(target.batchSize ?? plan.quantity ?? plan.estimatedMinutes ?? 10),
            );
            if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 10000) {
              throw new Error('The planned review capacity must be between 1 and 10,000 cards.');
            }
            dynamicReviewCapacity = capacity;
          } else {
            await loadVocabularyCatalog(undefined, {
              entryIds: [...new Set((target.cards || []).map(ref => ref.entryId))],
              force: Boolean(options.force),
            });
            target = { ...target, binding: 'frozen' };
          }
          if (dynamicReviewCapacity === undefined) {
            if (!isVocabularySessionSelection({ kind: 'planned-review', planId, cards: target.cards })) {
              throw new Error('The planned review target is invalid. Return to Planning and retry.');
            }
            const vocabulary = [
              ...new Map(
                [...vocab.VOCABULARY_CATALOG.entries, ...stateRef.current.vocabulary].map(entry => [
                  entry.id,
                  entry,
                ]),
              ).values(),
            ] as StudyState['vocabulary'];
            const cards = vocab.getVocabularyReviewQueue(
              { ...stateRef.current, vocabulary },
              {
                mode: target.assessmentMode as Exclude<
                  Parameters<typeof vocab.getVocabularyReviewQueue>[1],
                  undefined
                >['mode'],
                dueOnly: false,
              },
            );
            if (
              target.cards.some(
                ref => !cards.some(card => card.entryId === ref.entryId && card.senseId === ref.senseId),
              )
            ) {
              throw new Error('Some selected review words are unavailable. Retry loading them.');
            }
          }
        }
      } else {
        const examSkill = skill === 'listening' ? 'listening' : 'reading';
        const reviewId = (target?.type === 'exam-review' ? target.attemptId : undefined) || plan.attemptId;
        if (plan.kind.endsWith('review')) {
          if (
            !reviewId ||
            typeof reviewId !== 'string' ||
            !stateRef.current.examAttempts.some(
              attempt => attempt.id === reviewId && attempt.skill === examSkill,
            )
          ) {
            throw new Error('The selected attempt is unavailable. Retry loading your review.');
          }
          target = { type: 'exam-review', skill: examSkill, attemptId: reviewId };
          plan.attemptId = reviewId;
        } else {
          let sectionId =
            ((target?.type === 'section' || target?.type === 'intensive' ? target.sectionId : undefined) ||
              plan.sectionId) ??
            null;
          if (!sectionId) {
            const catalog = await loadExamCatalog(examSkill, undefined, { force: Boolean(options.force) });
            const availableSections = catalog.sections
              .filter(section => section.skill === examSkill && section.status === 'ready')
              .slice()
              .sort((a, b) => String(a.id).localeCompare(String(b.id)));
            const serial =
              Number(String(plan.dateKey || dateKey(new Date())).replaceAll('-', '')) +
              (Number(plan.rotationIndex) || 0);
            const tried = new Set(
              (stateRef.current.examAttempts || [])
                .filter(attempt => attempt.skill === examSkill && attempt.status === 'completed')
                .flatMap(attempt => attempt.sectionIds),
            );
            const fresh = availableSections.filter(section => !tried.has(section.id));
            const choices = fresh.length ? fresh : availableSections;
            sectionId = choices[serial % choices.length]?.id ?? null;
          }
          if (!sectionId) throw new Error('No practice section is available. Retry loading the bank.');
          const scoped = await loadExamSections([sectionId], { force: Boolean(options.force) });
          const section = scoped.sections.find(
            row => row.id === sectionId && row.skill === examSkill && row.status === 'ready',
          );
          if (!section || !sectionQuestionsComplete(section, scoped.questions)) {
            throw new Error('The selected section is incomplete. Retry loading it.');
          }
          if (plan.kind === 'listening-intensive') {
            const sentenceId =
              (target?.type === 'intensive' ? target.sentenceId : undefined) || plan.sentenceId;
            if (!sentenceId || !section.sentences.some(sentence => sentence.id === sentenceId)) {
              throw new Error('The selected listening sentence is unavailable. Retry loading it.');
            }
            target = {
              type: 'intensive',
              skill: 'listening',
              sectionId,
              sentenceId,
              ...(isListeningCheckPlan(plan) ? { reviewMode: 'listening-check' as const } : {}),
            };
            plan.sentenceId = sentenceId;
          } else {
            const questions = scoped.questions
              .filter(question => question.sectionId === sectionId)
              .slice()
              .sort((a, b) => a.number - b.number);
            const preserveScope = Boolean(
              plan.startedAt ||
                plan.linkedSessionId ||
                (stateRef.current.examAttempts || []).some(attempt => attempt.planId === planId),
            );
            const questionIds =
              preserveScope && target?.type === 'section' && target.questionIds?.length
                ? target.questionIds
                : questions.map(question => question.id);
            if (questionIds.some(id => !questions.some(question => question.id === id))) {
              throw new Error('The selected questions are unavailable. Retry loading this task.');
            }
            target = {
              type: 'section',
              skill: examSkill,
              sectionId,
              mode: 'practice',
              questionIds,
              ...(!preserveScope
                ? { questionScope: 'full-section' as const }
                : target?.type === 'section' && target.questionScope
                  ? { questionScope: target.questionScope }
                  : {}),
            };
            plan.quantity = sectionQuestionCount(
              section,
              questions.filter(question => questionIds.includes(question.id)),
            );
          }
          plan.sectionId = sectionId;
        }
      }
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
      const saved = await mutatePlans(async draft => {
        const current = draft.plans.find(row => row.id === planId);
        if (!current || JSON.stringify(current) !== initial) {
          throw new Error('This task changed while loading. Retry to open the current task.');
        }
        if (dynamicReviewCapacity !== undefined && target?.type === 'vocabulary') {
          const now = new Date();
          const vocabTarget = target;
          const reserved = new Set(
            draft.plans
              .filter(
                row =>
                  row.id !== planId &&
                  ['pending', 'in_progress'].includes(row.status) &&
                  row.target?.type === 'vocabulary' &&
                  row.target.binding !== 'dynamic' &&
                  row.target.assessmentMode === vocabTarget.assessmentMode,
              )
              .flatMap(row =>
                row.target?.type === 'vocabulary'
                  ? (row.target.cards || []).map(ref => JSON.stringify([ref.entryId, ref.senseId]))
                  : [],
              ),
          );
          const { selectScheduledVocabularyReview } = await import('./fieldbookVocabulary');
          const cards = selectScheduledVocabularyReview(
            draft,
            vocabTarget as unknown as ReviewScope,
            now,
            dynamicReviewCapacity,
            current.origin === 'manual' ? new Set() : reserved,
          ).map(({ entryId, senseId }) => ({ entryId, senseId }));
          noLongerDue = cards.length === 0;
          if (noLongerDue && Date.parse(vocabTarget.reviewAvailableAt || '') > now.getTime()) {
            const availableAt = new Date(vocabTarget.reviewAvailableAt || '').toLocaleString('en-GB', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            });
            throw new Error(`This review is expected from ${availableAt}. It remains on your plan.`);
          }
          if (noLongerDue && current.origin === 'manual') {
            throw new Error(
              'No questions match this task right now. The task remains scheduled. Try its date or change its range.',
            );
          }
          target = { ...vocabTarget, binding: noLongerDue ? 'dynamic' : 'frozen', cards };
          if (
            !noLongerDue &&
            !isVocabularySessionSelection({ kind: 'planned-review', planId, cards })
          ) {
            throw new Error('The planned review target is invalid. Return to Planning and retry.');
          }
        }
        Object.assign(current, {
          target,
          questionId: plan.questionId,
          sectionId: plan.sectionId,
          sentenceId: plan.sentenceId,
          attemptId: plan.attemptId,
          ...(target?.type === 'section' ? { quantity: plan.quantity } : {}),
          ...(plan.speakingGroups ? { speakingGroups: plan.speakingGroups } : {}),
        });
        if (noLongerDue) {
          current.status = 'skipped';
          current.skipReason = 'no-longer-due';
          current.updatedAt = new Date().toISOString();
          if (draft.activePlanId === planId) draft.activePlanId = null;
        } else {
          domainStartPlan(draft, planId);
        }
        if (skill !== 'vocabulary') draft.settings.activeSkill = skill;
      }, options);
      if (!saved) return false;
      if (noLongerDue || !stillOnSource()) return true;
      setActiveDeskMode(inferredDeskMode(plan));
      if (skill === 'vocabulary' && target?.type === 'vocabulary') {
        const params = new URLSearchParams({
          planId,
          returnTo: sourceUrl,
          mode: target.assessmentMode,
          dueOnly: 'false',
          batchSize: String(target.cards.length),
          batchCards: JSON.stringify(target.cards),
        });
        if (target.mode === 'learning-batch') {
          params.set('batch', String(target.batchIndex));
          params.set('batchSize', String(target.batchSize));
          openVocabularyTask(
            `/vocabulary/wordbooks/${encodeURIComponent(target.bookId || '')}/groups/${encodeURIComponent(
              target.unitId || '',
            )}/learn?${params}`,
          );
        } else {
          openVocabularyTask(`/vocabulary/review?${params}`);
        }
      } else if (skill === 'reading' || skill === 'listening') {
        const path = receptivePlanPath({ ...plan, target }, skill);
        const params = new URLSearchParams({ planId });
        if (target?.type === 'section' && target.questionIds) {
          params.set('questions', JSON.stringify(target.questionIds));
        }
        openExamTask(`${path}${path.includes('?') ? '&' : '?'}${params}`);
      } else if (plan.kind === 'review') {
        navigate('/review');
      } else if (skill === 'speaking') {
        const questionTarget = target?.type === 'question' ? target : null;
        startSpeakingPractice(
          plan.questionId ?? null,
          questionTarget?.part || '2',
          typeof plan.storyId === 'string' ? plan.storyId : undefined,
        );
        const nextPrompt =
          questionTarget?.prompts?.find(
            prompt => !(plan.completedPromptKeys || []).includes(prompt.promptKey),
          ) || questionTarget?.prompts?.[0];
        setQuestionIndex(
          Math.max(0, nextPrompt ? (questionTarget?.prompts?.indexOf(nextPrompt) ?? 0) : 0),
        );
        if (
          plan.questionId &&
          setSpeakingDraft(plan.questionId, {
            ...nextPrompt,
            practiceMode: questionTarget?.mode || 'full',
            targetErrorIds: plan.targetErrorIds || [],
          })
        ) {
          scheduleDraftPersist();
        }
      } else if (plan.questionId) {
        const questionTarget = target?.type === 'question' ? target : null;
        const existing = normalizeDraft(stateRef.current.drafts[plan.questionId]);
        if (
          setWritingDraft(plan.questionId, existing.text, {
            practiceMode: questionTarget?.mode || 'full',
            targetErrorIds: plan.targetErrorIds || [],
          })
        ) {
          scheduleDraftPersist();
        }
        chooseQuestion(plan.questionId, { planned: true });
      }
      return true;
    },
    [
      alive,
      chooseQuestion,
      ensureAccountModule,
      ensureQuestionBank,
      latestAccountLocation,
      legacyStartPlan,
      loadEpoch,
      loadVocabularyCatalog,
      mutatePlans,
      navigate,
      scheduleDraftPersist,
      setActiveDeskMode,
      setQuestionIndex,
      setSpeakingDraft,
      setWritingDraft,
      startSpeakingPractice,
      stateRef,
    ],
  );

  const saveStudySettings = useCallback(
    async (
      input: Partial<Omit<StudySettings, 'planning' | 'vocabulary'>> & {
        planning?: Partial<PlanningPreferences>;
        vocabulary?: Partial<VocabularyPreferences>;
      } & Record<string, unknown>,
    ): Promise<boolean> => {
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
        if (alive.current && owner === accountId() && epoch === loadEpoch.current) {
          const detail = classifyError(error);
          studySettingsErrorCodeRef.current =
            detail.code === 'PLANNING_CONFLICT' ? 'SETTINGS_CONFLICT' : detail.code;
          studySettingsErrorRef.current =
            'Could not load your study data. Your changes are still here. Check your connection and retry.';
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
      const operation = saveQueue.current
        .catch(() => {})
        .then(async (): Promise<boolean> => {
          try {
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            const current = cloneCollections(stateRef.current, ['settings', 'plans', 'activePlanId']);
            applyCommittedVocabulary(current, owner);
            const beforeVocabulary = JSON.stringify(current.settings.vocabulary);
            const studyChanges = Object.fromEntries(
              Object.entries(changes).filter(([key]) => key !== 'vocabulary'),
            );
            const currentSettingsRecord = current.settings as unknown as Record<string, unknown>;
            const change: CommittedStudySetting = {
              owner,
              before: Object.fromEntries(
                Object.keys(studyChanges).map(key => [key, JSON.stringify(currentSettingsRecord[key])]),
              ),
              after: studyChanges,
              beforeVocabulary: Object.prototype.hasOwnProperty.call(changes, 'vocabulary')
                ? beforeVocabulary
                : undefined,
              removedPlanIds: [],
              removedPlans: [],
              addedPlans: [],
              beforeActivePlanId: current.activePlanId,
              afterActivePlanId: current.activePlanId,
            };
            const previousPlanningKey = planningSettingsKey(current.settings);
            Object.assign(current.settings, studyChanges);
            if (Object.prototype.hasOwnProperty.call(changes, 'vocabulary')) {
              current.settings.vocabulary = normalizeVocabularyPreferences({
                ...current.settings.vocabulary,
                ...(changes.vocabulary as Record<string, unknown>),
              });
            }
            if (planningSettingsKey(current.settings) !== previousPlanningKey) {
              const previousPlans = structuredClone(current.plans);
              const { ensureUnifiedPlansAsync } = await import('../lib/planTemplates');
              if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
              try {
                const evidence = await readBoundPlanningEvidence(current.plans);
                await ensureUnifiedPlansAsync(current, new Date(), undefined, evidence);
                if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
                await bindCurrentPlanTargets(current);
              } catch (error) {
                if (
                  alive.current &&
                  owner === accountId() &&
                  epoch === loadEpoch.current &&
                  generation === saveGeneration.current
                ) {
                  const detail = classifyError(error);
                  studySettingsErrorCodeRef.current =
                    detail.code === 'PLANNING_CONFLICT' ? 'SETTINGS_CONFLICT' : detail.code;
                  setSaveFailed(false);
                  setSaveStatus('failed');
                  studySettingsErrorRef.current = `${
                    error instanceof Error ? error.message : 'Could not load the planned exercises.'
                  } Your changes are still here. Retry saving.`;
                  setStudySettingsError(studySettingsErrorRef.current);
                }
                return false;
              }
              // Replay only the canonical planner/binder changes, preserving concurrent plan edits.
              const previousById = new Map(previousPlans.map(plan => [plan.id, JSON.stringify(plan)]));
              const currentById = new Map(current.plans.map(plan => [plan.id, JSON.stringify(plan)]));
              change.removedPlans = previousPlans.filter(
                plan => currentById.get(plan.id) !== JSON.stringify(plan),
              );
              change.removedPlanIds = change.removedPlans.map(plan => plan.id);
              change.addedPlans = current.plans.filter(
                plan => previousById.get(plan.id) !== JSON.stringify(plan),
              );
              change.afterActivePlanId = current.activePlanId;
            }
            let saved = false;
            let capturedDetail: SaveErrorDetail | null = null;
            let capturedMessage = '';
            const collections: AccountCollection[] = ['profile', 'plans'];
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            try {
              saved = await saveState(
                current,
                message => {
                  if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return;
                  capturedMessage = message;
                  studySettingsErrorRef.current = `${message} Your changes are still here.`;
                  setStudySettingsError(studySettingsErrorRef.current);
                },
                {
                  collections,
                  onErrorDetail: detail => {
                    capturedDetail = detail;
                  },
                },
              );
            } catch (error) {
              saved = false;
              capturedDetail = classifyError(error);
            }
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            if (!saved) {
              const resolved =
                (capturedDetail as SaveErrorDetail | null) ||
                classifyError({ message: capturedMessage });
              studySettingsErrorCodeRef.current =
                resolved.code === 'PLANNING_CONFLICT' ? 'SETTINGS_CONFLICT' : resolved.code;
            } else {
              studySettingsErrorCodeRef.current = null;
            }
            if (generation === saveGeneration.current) {
              setSaveFailed(false);
              setSaveStatus(saved ? 'saved' : 'failed');
            }
            if (saved) {
              const commitSeq = nextEnqueueSeq.current;
              change.commitSeq = commitSeq;
              committedStudySettings.current.push(change);
              if (Object.prototype.hasOwnProperty.call(changes, 'vocabulary')) {
                committedVocabularyPreferences.current.push({
                  owner,
                  before: beforeVocabulary,
                  after: structuredClone(current.settings.vocabulary),
                  commitSeq,
                });
              }
              const next = cloneCollections(stateRef.current, ['settings', 'plans', 'activePlanId']);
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
    },
    [
      acknowledgeSaved,
      alive,
      applyCommittedVocabulary,
      beginSaveOp,
      bindCurrentPlanTargets,
      committedStudySettings,
      committedVocabularyPreferences,
      completingAttempt,
      endSaveOp,
      ensureAccountModule,
      loadEpoch,
      loadVocabularyCatalog,
      nextEnqueueSeq,
      pendingAutomaticSave,
      saveGeneration,
      saveQueue,
      setPlansRevision,
      setSaveFailed,
      setSaveStatus,
      setState,
      stateRef,
    ],
  );

  const ensurePlansForSkill = useCallback(() => {
    const current = stateRef.current;
    const statuses = getCollectionStatuses();
    if (statuses && Object.values(ACCOUNT_MODULES).flat().some(key => statuses[key] !== 'ready')) {
      return current.plans.filter(plan => planMatchesSkill(plan, activeSkill));
    }
    if (
      (activeSkill === 'writing' || activeSkill === 'speaking') &&
      bankStatus[activeSkill] !== 'ready'
    ) {
      return current.plans.filter(plan => planMatchesSkill(plan, activeSkill));
    }
    const owner = accountId();
    const epoch = loadEpoch.current;
    void import('../lib/planTemplates').then(({ ensurePlans }) => {
      if (!alive.current || accountId() !== owner || loadEpoch.current !== epoch) return;
      const draft = cloneCollections(stateRef.current, ['plans']);
      let changed = false;
      ensurePlans(draft, activeSkill, () => {
        changed = true;
      });
      if (changed) void persistNow(draft);
    });
    return current.plans.filter(plan => planMatchesSkill(plan, activeSkill));
  }, [activeSkill, alive, bankStatus, loadEpoch, persistNow, stateRef]);

  const getStudySettingsError = useCallback(() => studySettingsErrorRef.current, []);
  const getStudySettingsErrorCode = useCallback(() => studySettingsErrorCodeRef.current, []);
  const getPlanningErrorCode = useCallback(() => planningErrorCodeRef.current, []);

  return {
    startPlan,
    mutatePlans,
    saveBacklogPreview,
    changePlan,
    refreshUnifiedPlans,
    ensurePlansForSkill,
    saveStudySettings,
    activeSkill,
    setSkill,
    plansRevision,
    studySettingsError,
    setStudySettingsError,
    studySettingsErrorRef,
    studySettingsErrorCodeRef,
    planningErrorCodeRef,
    getStudySettingsError,
    getStudySettingsErrorCode,
    getPlanningErrorCode,
  };
}

export type FieldbookPlanning = ReturnType<typeof useFieldbookPlanning>;
