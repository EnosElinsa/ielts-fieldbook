import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import type { Location, NavigateFunction } from 'react-router-dom';
import { buildAssessmentRequestWithVocabulary as buildAssessmentRequest } from '../domain/assessment';
import { normalizedScript, writingErrorMatchesSource } from '../domain/writingFeedback';
import { attemptSections } from '../domain/desk';
import {
  completePlan,
  completePlanIfMatched,
  errorReviewSatisfied,
  reviewError,
  selectWritingQuestion,
  type StudyPlan,
} from '../domain/plans';
import {
  buildSpeakingAssessmentRequest,
  speakingPrompts,
  speakingResponseDraft,
  updateSpeakingResponse,
} from '../domain/speaking';
import type {
  Draft,
  PracticeMode,
  SpeakingTopic,
  StudyState,
  WritingQuestion,
} from '../domain/state';
import { createAttempt, draftText, normalizeDraft, type Attempt } from '../domain/state';
import { updateStory } from '../domain/stories';
import { dateKey } from '../domain/utils';
import { cloneCollections } from '../lib/cloneCollections';
import { speakingKinds } from '../lib/format';
import { navigateWithPracticeGuard } from '../lib/practiceNavigation';
import { downloadFile } from '../storage';
import { deletePendingAudio } from '../storage/pendingAudio';
import { accountSignal } from '../storage/accountIdentity';
import { accountId } from '../storage/remote';
import type { ModalName, PendingAttempt } from './ModalContext';
import type { FeedbackRetry } from './commitAssessment';
import { FALLBACK_QUESTIONS } from './useFieldbookModules';
import {
  type FieldbookPersistence,
  type SaveErrorDetail,
  type SaveQueueOptions,
} from './useFieldbookPersistence';

export function inferredDeskMode(plan: Partial<StudyPlan> | null | undefined): string {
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

export function planMatchesSkill(
  plan: Partial<StudyPlan> | null | undefined,
  activeSkill: string,
): boolean {
  if (!plan) return false;
  if (String(plan.kind).startsWith('reading')) return activeSkill === 'reading';
  if (String(plan.kind).startsWith('listening')) return activeSkill === 'listening';
  if (activeSkill === 'reading' || activeSkill === 'listening') return false;
  if (plan.kind === 'review' || plan.kind === 'vocabulary') return true;
  if (plan.kind === 'writing-mock') return activeSkill === 'writing';
  if (plan.kind === 'speaking-mock') return activeSkill === 'speaking';
  if (activeSkill === 'speaking') return speakingKinds().includes(String(plan.kind || ''));
  return !speakingKinds().includes(String(plan.kind || ''));
}

export type UseFieldbookDraftsAndAttemptsDeps = {
  state: StudyState;
  setState: Dispatch<SetStateAction<StudyState>>;
  stateRef: MutableRefObject<StudyState>;
  loadEpoch: MutableRefObject<number>;
  alive: MutableRefObject<boolean>;
  completingAttempt: MutableRefObject<boolean>;
  latestAccountLocation: MutableRefObject<Location>;
  navigate: NavigateFunction;
  toast: (message: string) => void;
  openModal: (name: string | null) => void;
  closeModal: () => void;
  pendingAttemptRef: MutableRefObject<PendingAttempt | null>;
  setPendingAttempt: Dispatch<SetStateAction<PendingAttempt | null>>;
  confirmReplacement: (options: {
    title?: string;
    description?: string;
    confirmLabel?: string;
    destructive?: boolean;
  }) => Promise<boolean>;
  selectedQuestionId: string;
  setSelectedQuestionId: Dispatch<SetStateAction<string>>;
  selectedTopicId: string | null;
  setSelectedTopicId: Dispatch<SetStateAction<string | null>>;
  ensureAccountModule: (module: string) => Promise<StudyState>;
  ensureCompleteAccount: () => Promise<StudyState>;
  ensureQuestionBank: (skill: string, force?: boolean) => Promise<unknown[]>;
  refreshPlanningState: () => Promise<unknown>;
  persistence: Pick<
    FieldbookPersistence,
    | 'draftTimer'
    | 'saveGeneration'
    | 'setSaveStatus'
    | 'setSaveFailed'
    | 'setSaveFailureMessage'
    | 'setDraftRevision'
    | 'markDraftEdited'
    | 'saveFeedback'
    | 'queueSave'
    | 'persist'
    | 'persistNow'
    | 'scheduleDraftPersist'
  >;
};

export function useFieldbookDraftsAndAttempts({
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
  ensureAccountModule,
  ensureCompleteAccount,
  ensureQuestionBank,
  refreshPlanningState,
  persistence,
}: UseFieldbookDraftsAndAttemptsDeps) {
  const {
    draftTimer,
    saveGeneration,
    setSaveStatus,
    setSaveFailed,
    setSaveFailureMessage,
    setDraftRevision,
    markDraftEdited,
    saveFeedback,
    queueSave,
    persist,
    persistNow,
    scheduleDraftPersist,
  } = persistence;

  const [deskPartOverride, setDeskPart] = useState<string | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [activeDeskMode, setActiveDeskMode] = useState<string | null>(null);
  const [checklistToastNeeded, setChecklistToastNeeded] = useState(false);

  const attemptSubmittedAt = useRef<{ id: string; at: string } | null>(null);
  const startingTargetedPractice = useRef(false);
  const failedImport = useRef<FeedbackRetry | null>(null);

  const accountLocation = latestAccountLocation.current;
  const accountRoute = accountLocation.pathname;

  const standaloneQuestionId =
    accountRoute === '/write' ? new URLSearchParams(accountLocation.search).get('questionId') : null;
  const standaloneWriting = Boolean(standaloneQuestionId);
  const activePlan = state.plans.find(item => item.id === state.activePlanId);
  const plannedWritingId =
    activePlan && ['1', '2', 'writing-mock'].includes(String(activePlan.kind))
      ? (activePlan.target?.type === 'question' ? activePlan.target.questionId : null) ||
        activePlan.questionId
      : null;
  const writingQuestionId =
    standaloneQuestionId || (accountRoute === '/write' ? plannedWritingId : null) || selectedQuestionId;
  const requestedId = standaloneQuestionId ?? (accountRoute === '/write' ? plannedWritingId : null);
  const writingQuestionUnavailable = requestedId != null && !state.questions.some(q => String(q.id) === String(requestedId));
  const selectedQuestion =
    state.questions.find(q => String(q.id) === String(writingQuestionId)) ||
    state.questions[0] ||
    FALLBACK_QUESTIONS[0];

  const plannedSpeaking =
    accountRoute.startsWith('/speak') &&
    activePlan?.status === 'in_progress' &&
    planMatchesSkill(activePlan, 'speaking')
      ? activePlan
      : null;
  const speakingTopicId =
    (plannedSpeaking?.target?.type === 'question' ? plannedSpeaking.target.questionId : null) ||
    plannedSpeaking?.questionId ||
    selectedTopicId;
  const selectedTopic =
    (speakingTopicId && state.speakingTopics.find(t => String(t.id) === String(speakingTopicId))) ||
    state.speakingTopics[0] ||
    null;
  const deskPart =
    (plannedSpeaking?.target?.type === 'question' ? plannedSpeaking.target.part : undefined) ||
    deskPartOverride ||
    String(selectedTopic?.part || '2');

  const currentDeskMode = useCallback(() => {
    if (standaloneWriting) return 'full';
    return (activePlan ? inferredDeskMode(activePlan) : null) || activeDeskMode || 'full';
  }, [standaloneWriting, activePlan, activeDeskMode]);

  const editingScope = accountSignal();
  const setWritingDraft = useCallback(
    (id: string, text: string, extra?: object) => {
      if (!alive.current || editingScope.aborted) return false;
      const current = normalizeDraft(stateRef.current.drafts[id]);
      const patch = Object.assign({}, extra || {}) as Record<string, unknown>;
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
      setSaveStatus('saving');
      setState(prev => ({
        ...prev,
        drafts: {
          ...prev.drafts,
          [id]: next,
        },
      }));
      return true;
    },
    [alive, editingScope, markDraftEdited, saveGeneration, setSaveStatus, setState, stateRef],
  );

  const setSpeakingDraft = useCallback(
    (topicId: string, patch: object) => {
      if (!alive.current || editingScope.aborted) return false;
      const current = normalizeDraft(stateRef.current.drafts[topicId]);
      const next = updateSpeakingResponse(current, patch as Partial<Draft>);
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
      setSaveStatus('saving');
      setState(prev => ({ ...prev, drafts: { ...prev.drafts, [topicId]: next } }));
      return true;
    },
    [alive, editingScope, markDraftEdited, saveGeneration, setSaveStatus, setState, stateRef],
  );

  const chooseQuestion = useCallback(
    (id: string, { planned = false } = {}) => {
      setSelectedQuestionId(String(id));
      navigate(planned ? '/write' : `/write?${new URLSearchParams({ questionId: String(id) })}`);
    },
    [navigate, setSelectedQuestionId],
  );

  const startSpeakingPractice = useCallback(
    (topicId: string | null, part: string, storyId?: string) => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      const topics = stateRef.current.speakingTopics || [];
      let topic = topicId ? topics.find(t => String(t.id) === String(topicId)) : null;
      if (!topic) {
        const wanted = String(part || '2');
        const pool =
          wanted === '3'
            ? topics.filter(t => Number(t.part) === 2)
            : topics.filter(t => String(t.part) === wanted);
        const usable = pool.filter(t => !t.incomplete);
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
        const story = (stateRef.current.stories || []).find(item => item.id === storyId);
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
          const nextState: StudyState = {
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
          void persistNow(nextState, { collections: ['stories', 'drafts'] });
        }
      }
      if (alive.current && accountId() === owner && epoch === loadEpoch.current) navigate('/speak');
    },
    [
      alive,
      loadEpoch,
      markDraftEdited,
      navigate,
      persistNow,
      saveGeneration,
      scheduleDraftPersist,
      setSelectedTopicId,
      setSpeakingDraft,
      stateRef,
    ],
  );

  const saveAttempt = useCallback(
    async (
      exportForReview: boolean,
      saveFields: { focus: string; next: string; errors: string },
      options?: SaveQueueOptions,
    ): Promise<boolean | undefined> => {
      const currentPending = pendingAttemptRef.current;
      if (!currentPending || completingAttempt.current) return;
      const completionOwner = accountId();
      const completionEpoch = loadEpoch.current;
      if (currentPending.owner && currentPending.owner !== completionOwner) return false;
      completingAttempt.current = true;
      try {
        await Promise.all([ensureAccountModule('productive'), ensureAccountModule('vocabulary')]);
      } catch {
        completingAttempt.current = false;
        saveFeedback(options)('Could not load your study data. Your response is still here.');
        return false;
      }
      if (!alive.current || completionOwner !== accountId() || loadEpoch.current !== completionEpoch) {
        completingAttempt.current = false;
        return false;
      }
      if (draftTimer.current) {
        window.clearTimeout(draftTimer.current);
        draftTimer.current = null;
      }
      const draft = cloneCollections(stateRef.current, [
        'drafts',
        'sessions',
        'errors',
        'plans',
        'activePlanId',
        'settings',
        'vocabularyStates',
        'vocabularyEvidence',
        'vocabularyActivities',
      ]);
      const speaking = currentPending.skill === 'speaking';
      const completionDrafts = structuredClone(draft.drafts);
      const question = currentPending.question;
      const mock = currentPending.planId && draft.plans.some(item => item.id === currentPending.planId && item.kind === 'writing-mock');
      const parent = !speaking && !mock && currentPending.practiceMode !== 'timed' && currentPending.parentSessionId
        ? draft.sessions.find(item => item.id === currentPending.parentSessionId && item.skill === 'writing'
            && String(item.questionId) === String(question.id) && String(item.type) === String((question as WritingQuestion).type))
        : null;
      // A desk reminder, a repeated question or a stale draft is not a targeted revision.
      const targets = speaking ? currentPending.targetErrorIds || [] : !parent || mock ? []
        : (currentPending.targetErrorIds || []).filter(id => {
            const mistake = draft.errors.find(item => item.id === id);
            return mistake && writingErrorMatchesSource(mistake, parent,
              draft.assessments.find(item => item.id === mistake.sourceAssessmentId));
          });
      // A retry after a lost response must send the identical payload, so the
      // same batch is replayed instead of being treated as new work.
      if (attemptSubmittedAt.current?.id !== currentPending.id) {
        attemptSubmittedAt.current = { id: currentPending.id, at: new Date().toISOString() };
      }
      const submittedAt = attemptSubmittedAt.current.at;
      const attempt = createAttempt(
        draft,
        {
          questionId: question.id,
          name: (question as WritingQuestion).name || (question as SpeakingTopic).title,
          type: speaking ? String(currentPending.part) : (question as WritingQuestion).type,
          essay: currentPending.essay,
          sections: speaking ? undefined : currentPending.sections,
          focus: saveFields.focus,
          next: saveFields.next,
          parentSessionId: speaking ? currentPending.parentSessionId : parent?.id,
          planId: currentPending.planId,
          skill: speaking ? 'speaking' : 'writing',
          part: speaking ? currentPending.part : '',
          notes: speaking ? currentPending.notes : '',
          audioId: speaking ? currentPending.audioId || null : null,
          ...(speaking && currentPending.audioAssessed ? { audioAssessed: true } : {}),
          ...(speaking && currentPending.promptKey
            ? {
                promptKey: currentPending.promptKey,
                promptText: currentPending.promptText,
                promptIndex: currentPending.promptIndex,
              }
            : {}),
          practiceMode: currentPending.practiceMode || currentDeskMode(),
          targetErrorIds: targets,
        },
        { id: () => currentPending.id, now: () => submittedAt },
      );
      saveFields.errors
        .split(/[;；]/)
        .map(value => value.trim())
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
            sourceAssessmentId: null,
            reviewCount: 0,
            lastReviewedAt: null,
            nextReviewAt: attempt.date,
            resolved: false,
          });
        });
      let matchedPlan = currentPending.planId
        ? completePlanIfMatched(draft, currentPending.planId, attempt)
        : null;
      const reviewed = parent && currentPending.reviewErrorId && targets.includes(currentPending.reviewErrorId)
        && normalizedScript(parent.essay) !== normalizedScript(attempt.essay) ? currentPending.reviewErrorId : null;
      if (reviewed) reviewError(draft, reviewed, submittedAt);
      // Reviewing the exact mistakes a bound task targets finishes that task, even from a rewrite.
      const finishReviewTasks = (target: StudyState) =>
        (target.plans || [])
          .filter(
            plan =>
              plan.kind === 'review' &&
              plan.status === 'in_progress' &&
              plan.target?.type === 'error-review' &&
              reviewed && plan.target.errorIds.includes(reviewed) &&
              errorReviewSatisfied(target, plan),
          )
          .forEach(plan => completePlan(target, plan.id, { completedAt: submittedAt }));
      if (!speaking) finishReviewTasks(draft);
      if (speaking) {
        if (currentPending.promptKey) {
          draft.drafts[question.id] = updateSpeakingResponse(draft.drafts[question.id], {
            ...currentPending,
            practiceMode: currentPending.practiceMode as PracticeMode | undefined,
            transcript: '',
            notes: '',
            parentSessionId: null,
          });
        } else {
          draft.drafts[question.id] = normalizeDraft({
            ...normalizeDraft(draft.drafts[question.id]),
            transcript: '',
            notes: '',
            parentSessionId: null,
          });
        }
      } else {
        const current = normalizeDraft(draft.drafts[question.id]);
        draft.drafts[question.id] = {
          ...current,
          text: '',
          parentSessionId: null,
          targetErrorIds: [],
          sections: currentPending.keepPracticeNotes ? current.sections : undefined,
        };
      }
      let committed = draft;
      let liveBaseline = completionDrafts;
      let firstCommit = true;
      let conflictRetried = false;
      const saveCollections = [
        'drafts',
        'sessions',
        'errors',
        'plans',
        'profile',
        'vocabularyStates',
        'vocabularyEvidence',
        'vocabularyActivities',
      ];
      while (true) {
        let attemptFeedback = '';
        let attemptErrorDetail: SaveErrorDetail | null = null;
        const saved = await queueSave(committed, !firstCommit, true, {
          ...options,
          submittedDraftId: question.id,
          collections: saveCollections,
          onError: message => {
            attemptFeedback = message;
          },
          onErrorDetail: detail => {
            attemptErrorDetail = detail;
          },
        });
        firstCommit = false;
        if (!alive.current || accountId() !== completionOwner || loadEpoch.current !== completionEpoch) {
          completingAttempt.current = false;
          return false;
        }
        if (!saved) {
          const detailCode = (attemptErrorDetail as SaveErrorDetail | null)?.code;
          // The schedule changed elsewhere. Re-read it, re-apply this submission's task completion and retry once.
          const isConflict =
            detailCode === 'PLANNING_CONFLICT' ||
            detailCode === 'SETTINGS_CONFLICT' ||
            /changed on another device|baseline conflict|refresh.*preview/i.test(attemptFeedback);
          if (!conflictRetried && isConflict) {
            conflictRetried = true;
            try {
              await refreshPlanningState();
              if (
                !alive.current ||
                accountId() !== completionOwner ||
                loadEpoch.current !== completionEpoch
              ) {
                completingAttempt.current = false;
                return false;
              }
              const latest = stateRef.current;
              const rebuilt: StudyState = {
                ...committed,
                plans: structuredClone(latest.plans),
                activePlanId: latest.activePlanId,
                settings: structuredClone(latest.settings),
              };
              matchedPlan = currentPending.planId
                ? completePlanIfMatched(rebuilt, currentPending.planId, attempt)
                : null;
              if (!speaking) finishReviewTasks(rebuilt);
              committed = rebuilt;
              continue;
            } catch {
              /* Report the original failure below. */
            }
          }
          completingAttempt.current = false;
          if (options?.onError) {
            options.onError(attemptFeedback || 'Could not save to your account. Try again.');
          } else {
            setSaveFailureMessage(attemptFeedback || 'Could not save to your account. Try again.');
            setSaveFailed(true);
          }
          return false;
        }
        const liveDrafts = structuredClone(stateRef.current.drafts);
        const mergedDrafts = structuredClone(committed.drafts);
        // Rebase only edits made during this RPC. Unchanged response fields retain
        // the acknowledged completion (including the cleared submitted response).
        new Set([...Object.keys(liveBaseline), ...Object.keys(liveDrafts)]).forEach(id => {
          if (JSON.stringify(liveDrafts[id]) === JSON.stringify(liveBaseline[id])) return;
          if (!Object.prototype.hasOwnProperty.call(liveDrafts, id)) {
            delete mergedDrafts[id];
            return;
          }
          const before = normalizeDraft(liveBaseline[id]);
          const live = normalizeDraft(liveDrafts[id]);
          const merged = normalizeDraft(mergedDrafts[id]);
          const beforeRecord = before as unknown as Record<string, unknown>;
          const liveRecord = live as unknown as Record<string, unknown>;
          const mergedRecord = merged as unknown as Record<string, unknown>;
          new Set([...Object.keys(before), ...Object.keys(live)]).forEach(field => {
            if (field === 'responses' || JSON.stringify(beforeRecord[field]) === JSON.stringify(liveRecord[field])) {
              return;
            }
            if (Object.prototype.hasOwnProperty.call(live, field)) mergedRecord[field] = liveRecord[field];
            else delete mergedRecord[field];
          });
          if (before.responses || live.responses) {
            const responses = { ...merged.responses };
            new Set([
              ...Object.keys(before.responses || {}),
              ...Object.keys(live.responses || {}),
            ]).forEach(key => {
              if (JSON.stringify(before.responses?.[key]) === JSON.stringify(live.responses?.[key])) return;
              if (Object.prototype.hasOwnProperty.call(live.responses || {}, key)) {
                responses[key] = live.responses![key];
              } else {
                delete responses[key];
              }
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
      if (speaking && currentPending.audioId) {
        void deletePendingAudio(
          completionOwner,
          question.id,
          currentPending.part || '',
          currentPending.promptKey,
        );
      }
      attemptSubmittedAt.current = null;
      setPendingAttempt(null);
      closeModal();
      if (exportForReview) {
        if (speaking) {
          downloadFile(
            `ielts-speaking-assessment-request-${attempt.id}.md`,
            buildSpeakingAssessmentRequest(attempt, question as Partial<SpeakingTopic>, {
              audioAssessed: Boolean(currentPending.audioAssessed || attempt.audioAssessed),
            }),
            'text/markdown',
          );
        } else {
          downloadFile(
            `ielts-assessment-request-${question.id}-${dateKey(new Date())}.md`,
            buildAssessmentRequest(attempt, question as Partial<WritingQuestion>),
            'text/markdown',
          );
        }
      }

      const activePlanAfter =
        matchedPlan && currentPending.planId
          ? committed.plans.find(item => item.id === currentPending.planId)
          : null;
      if (speaking && currentPending.promptKey) {
        const target = normalizeDraft(committed.drafts[question.id]).targetPrompt;
        const planTarget = activePlanAfter?.target;
        const sameGroup =
          activePlanAfter?.status === 'in_progress' &&
          planTarget?.type === 'question' &&
          String(planTarget.part) === String(currentPending.part) &&
          String(planTarget.questionId) === String(question.id);
        const prompts =
          sameGroup && planTarget?.type === 'question'
            ? planTarget.prompts || []
            : target?.promptKey
              ? [target]
              : speakingPrompts(question as Partial<SpeakingTopic>, currentPending.part);
        const completed = sameGroup
          ? new Set(activePlanAfter.completedPromptKeys || [])
          : new Set(
              committed.sessions
                .filter(
                  session =>
                    session.skill === 'speaking' &&
                    String(session.questionId) === String(question.id) &&
                    String(session.part) === String(currentPending.part) &&
                    (session.planId || null) === (currentPending.planId || null),
                )
                .map(session => session.promptKey),
            );
        const next = prompts.findIndex(prompt => !completed.has(prompt.promptKey));
        if (next >= 0 && (!activePlanAfter || sameGroup)) {
          setQuestionIndex(next);
          setDraftRevision(value => value + 1);
          toast('Response saved. Next question.');
          return true;
        }
      }
      if (
        activePlanAfter &&
        activePlanAfter.kind === 'writing-mock' &&
        activePlanAfter.status === 'in_progress' &&
        activePlanAfter.stage === 'task2'
      ) {
        setActiveDeskMode('timed');
        const mockTarget = activePlanAfter.target;
        const next =
          mockTarget?.type === 'question' && mockTarget.questionId
            ? committed.questions.find(q => String(q.id) === mockTarget.questionId)
            : selectWritingQuestion(committed, '2', committed.questions) ||
              committed.questions.find(item => item.type === '2') ||
              committed.questions[0];
        if (next) chooseQuestion(next.id, { planned: true });
        toast('Task 1 is saved. Task 2 is next, 40 minutes.');
        return;
      }
      if (
        activePlanAfter &&
        activePlanAfter.kind === 'speaking-mock' &&
        activePlanAfter.status === 'in_progress'
      ) {
        setActiveDeskMode('timed');
        const part =
          activePlanAfter.stage === 'p1' ? '1' : activePlanAfter.stage === 'p2' ? '2' : '3';
        const topicId = activePlanAfter.questionId || question.id;
        startSpeakingPractice(topicId, part);
        toast(part === '2' ? 'Part 1 is saved. Part 2 is next.' : 'Part 2 is saved. Part 3 is next.');
        return;
      }

      const completedPlanParam =
        matchedPlan && activePlanAfter?.status === 'completed'
          ? `&completedPlan=${encodeURIComponent(activePlanAfter.id)}`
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
      alive,
      chooseQuestion,
      closeModal,
      completingAttempt,
      currentDeskMode,
      draftTimer,
      ensureAccountModule,
      loadEpoch,
      navigate,
      pendingAttemptRef,
      queueSave,
      refreshPlanningState,
      saveFeedback,
      setDraftRevision,
      setPendingAttempt,
      setSaveFailed,
      setSaveFailureMessage,
      setState,
      startSpeakingPractice,
      stateRef,
      toast,
    ],
  );

  const importFeedback = useCallback(
    async (text: string, filename: string) => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      try {
        await ensureCompleteAccount();
      } catch (cause) {
        if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
          return { saved: false };
        }
        throw cause;
      }
      if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) {
        return { saved: false };
      }
      const { commitAssessment, feedbackRequest } = await import('./commitAssessment');
      const current = () => alive.current && owner === accountId() && epoch === loadEpoch.current;
      if (!current()) return { saved: false };
      const previous = failedImport.current;
      const request = previous && previous.owner === owner && previous.epoch === epoch &&
        previous.text === text && previous.filename === filename
        ? previous : feedbackRequest(owner, epoch, text, filename);
      const result = await commitAssessment(stateRef, setState, queueSave, current, request);
      if (!current()) return { saved: false };
      failedImport.current = result.saved || result.invalid ? null : request;
      return result;
    },
    [alive, ensureCompleteAccount, loadEpoch, queueSave, setState, stateRef],
  );

  const openFeedbackImport = useCallback(() => openModal('assessment' satisfies ModalName), [openModal]);

  const toggleFavorite = useCallback(
    (id: string, skill: string) => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) {
        return Promise.resolve(false);
      }
      return persist(
        draft => {
          const favorites = draft.settings.favoriteQuestions || [];
          const key = `${skill}:${id}`;
          draft.settings.favoriteQuestions = favorites.includes(key)
            ? favorites.filter(value => value !== key)
            : [...favorites, key];
        },
        { collections: ['profile'] },
      );
    },
    [alive, loadEpoch, persist],
  );

  const startTargetedPractice = useCallback(
    (session: Attempt | null | undefined, errorId: string | null = null) => {
      if (!session || startingTargetedPractice.current) return Promise.resolve(false);
      const owner = accountId();
      const epoch = loadEpoch.current;
      const path = session.skill === 'speaking' ? '/speak' : '/write';
      const begin = async () => {
        if (
          !alive.current ||
          owner !== accountId() ||
          epoch !== loadEpoch.current ||
          startingTargetedPractice.current
        ) {
          return false;
        }
        startingTargetedPractice.current = true;
        try {
          const speaking = session.skill === 'speaking';
          const id = String(session.questionId);
          try {
            await ensureQuestionBank(speaking ? 'speaking' : 'writing');
          } catch {
            toast('Could not load the source question. Try again.');
            return false;
          }
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
          const source = (speaking ? stateRef.current.speakingTopics : stateRef.current.questions).find(
            item => String(item.id) === id,
          );
          if (!source) {
            toast('The source question is unavailable. Your draft has been kept.');
            return false;
          }
          const targetErrorIds = stateRef.current.errors
            .filter(error => error.sourceSessionId === session.id && (errorId ? error.id === errorId : speaking && !error.resolved))
            .filter(error => speaking || writingErrorMatchesSource(error, session,
              stateRef.current.assessments.find(report => report.id === error.sourceAssessmentId)))
            .map(error => error.id);
          if (errorId && !targetErrorIds.includes(errorId)) {
            toast('This correction could not be matched to the saved response. Your draft has been kept.');
            return false;
          }
          const practiceMode = (speaking && session.practiceMode === 'timed') || [
            'overview',
            'outline',
            'compare',
            'body',
            'speak-blind',
            'speak-notes',
            'speak-full',
            'speaking',
          ].includes(session.practiceMode)
            ? session.practiceMode
            : 'full';
          const targetedPrompt =
            speaking && session.promptKey
              ? {
                  promptKey: session.promptKey,
                  promptText: session.promptText || '',
                  promptIndex: session.promptIndex || 0,
                  part: String(session.part || (source as SpeakingTopic).part || '2'),
                }
              : null;
          const nextDraft = normalizeDraft({
            text: speaking ? '' : session.essay,
            transcript: speaking ? session.essay : '',
            notes: session.notes || '',
            sections: speaking ? undefined : attemptSections(practiceMode, session.essay, session.sections),
            parentSessionId: session.id,
            targetErrorIds,
            practiceMode,
            ...targetedPrompt,
          });
          const existing =
            speaking && targetedPrompt
              ? speakingResponseDraft(stateRef.current.drafts[id], targetedPrompt.promptKey)
              : normalizeDraft(stateRef.current.drafts[id]);
          const content = (value: Draft) => JSON.stringify([
            value.text, value.transcript, value.notes, value.sections || null,
            value.parentSessionId, value.practiceMode, value.targetErrorIds,
          ]);
          const hasWork = Boolean(
            existing.text.trim() ||
              existing.transcript.trim() ||
              existing.notes.trim() ||
              Object.values(existing.sections || {}).some(value => String(value).trim()),
          );
          if (
            hasWork &&
            content(existing) !== content(nextDraft) &&
            !(await confirmReplacement({
              title: 'Replace existing draft?',
              description: 'Replace the existing response for this question with this attempt?',
              confirmLabel: 'Replace draft',
              destructive: true,
            }))
          ) {
            return false;
          }
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
          const live =
            speaking && targetedPrompt
              ? speakingResponseDraft(stateRef.current.drafts[id], targetedPrompt.promptKey)
              : normalizeDraft(stateRef.current.drafts[id]);
          if (content(live) !== content(existing)) {
            toast('The draft changed while confirmation was open. Try again.');
            return false;
          }
          const draft = cloneCollections(stateRef.current, ['drafts', 'settings', 'activePlanId']);
          draft.activePlanId = null;
          draft.drafts[id] = speaking
            ? normalizeDraft({
                ...updateSpeakingResponse(draft.drafts[id], nextDraft),
                ...(targetedPrompt ? { targetPrompt: targetedPrompt } : { targetPrompt: undefined }),
              })
            : nextDraft;
          draft.settings.activeSkill = speaking ? 'speaking' : 'writing';
          const saved = await persistNow(draft, { collections: ['drafts', 'profile'] });
          if (!alive.current || owner !== accountId() || epoch !== loadEpoch.current) return false;
          if (!saved) {
            toast('Could not save the new draft. Your copy is still here. Retry before continuing.');
            return false;
          }
          setActiveDeskMode(practiceMode);
          setDraftRevision(value => value + 1);
          if (speaking) {
            setSelectedTopicId(id);
            setDeskPart(String(session.part || (source as SpeakingTopic).part || '2'));
            setQuestionIndex(0);
          } else {
            setSelectedQuestionId(id);
          }
          closeModal();
          navigate(path);
          return true;
        } finally {
          startingTargetedPractice.current = false;
        }
      };
      let operation = Promise.resolve(false);
      navigateWithPracticeGuard(path, () => {
        operation = begin().catch(() => {
          if (alive.current && owner === accountId() && epoch === loadEpoch.current) {
            toast('Could not open this attempt. Try again.');
          }
          return false;
        });
      });
      return operation;
    },
    [
      alive,
      closeModal,
      confirmReplacement,
      ensureQuestionBank,
      loadEpoch,
      navigate,
      persistNow,
      setDraftRevision,
      setSelectedQuestionId,
      setSelectedTopicId,
      stateRef,
      toast,
    ],
  );

  const writingDraft = useCallback(
    (id: string) => draftText(state.drafts[id], 'writing'),
    [state.drafts],
  );

  const speakingDraft = useCallback(
    (id: string, promptKey?: string) => speakingResponseDraft(state.drafts[id], promptKey),
    [state.drafts],
  );

  return {
    selectedQuestion,
    writingQuestionUnavailable,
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
    setWritingDraft,
    setSpeakingDraft,
    writingDraft,
    speakingDraft,
    startSpeakingPractice,
    saveAttempt,
    importFeedback,
    openFeedbackImport,
    toggleFavorite,
    startTargetedPractice,
    checklistToastNeeded,
    setChecklistToastNeeded,
  };
}

export type FieldbookDraftsAndAttempts = ReturnType<typeof useFieldbookDraftsAndAttempts>;
