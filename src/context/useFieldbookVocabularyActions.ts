import {
  useCallback,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { completeVocabularyPlan } from '../domain/plans';
import type { StudyState } from '../domain/state';
import type { VocabularyCollectionChoice } from '../domain/vocabulary/collection';
import {
  normalizeVocabularyPreferences,
  type VocabularyPreferences,
} from '../domain/vocabulary/preferences';
import type { AddVocabularyInput } from '../domain/vocabulary/stateRuntime';
import type { VocabularySubmissionOutcome } from '../domain/vocabulary/submissionOutcome';
import type { VocabularyStatus, VocabularyStore } from '../domain/vocabulary/types';
import { cloneCollections } from '../lib/cloneCollections';
import { saveState, saveVocabularyImport, saveVocabularySession } from '../storage';
import { ACCOUNT_MODULES } from '../storage/accountModules';
import { clearVocabularyDraft, readVocabularyDraft } from '../storage/vocabularyDrafts';
import { accountId } from '../storage/remote';
import type {
  CommittedVocabularyField,
  FieldbookPersistence,
  SaveErrorCode,
  SaveErrorDetail,
  VocabularyFieldCollectionKey,
  VocabularyImportCollectionKey,
} from './useFieldbookPersistence';
import { classifyError } from './useFieldbookPersistence';

const vocabularyLists = ACCOUNT_MODULES.vocabulary;

type CommitFieldTarget = {
  key: VocabularyFieldCollectionKey;
  id: string;
  fields: string[];
};

export type UseFieldbookVocabularyActionsDeps = {
  setState: Dispatch<SetStateAction<StudyState>>;
  stateRef: MutableRefObject<StudyState>;
  loadEpoch: MutableRefObject<number>;
  alive: MutableRefObject<boolean>;
  completingAttempt: MutableRefObject<boolean>;
  ensureAccountModule: (
    module: string,
    options?: { entryIds?: string[]; force?: boolean },
  ) => Promise<StudyState>;
  refreshPlanningState: () => Promise<unknown>;
  mutatePlans: (
    mutate: (draft: StudyState) => void | Promise<void>,
    options?: { onError?: (message: string) => void; onErrorDetail?: (detail: SaveErrorDetail) => void },
  ) => Promise<boolean>;
  planningErrorCodeRef: MutableRefObject<SaveErrorCode | null>;
  studySettingsErrorRef: MutableRefObject<string>;
  studySettingsErrorCodeRef: MutableRefObject<SaveErrorCode | null>;
  setStudySettingsError: Dispatch<SetStateAction<string>>;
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
    | 'applyCommittedVocabulary'
    | 'committedVocabularyFields'
    | 'committedVocabularyImports'
    | 'committedVocabularyPreferences'
    | 'committedStudySettings'
    | 'committedPlanChanges'
    | 'committedExamExpansions'
  >;
};

export function useFieldbookVocabularyActions({
  setState,
  stateRef,
  loadEpoch,
  alive,
  completingAttempt,
  ensureAccountModule,
  refreshPlanningState,
  mutatePlans,
  planningErrorCodeRef,
  studySettingsErrorRef,
  studySettingsErrorCodeRef,
  setStudySettingsError,
  persistence,
}: UseFieldbookVocabularyActionsDeps) {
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
    applyCommittedVocabulary,
    committedVocabularyFields,
    committedVocabularyImports,
    committedVocabularyPreferences,
    committedStudySettings,
    committedPlanChanges,
    committedExamExpansions,
  } = persistence;

  const [vocabularyDueOnly, setVocabularyDueOnly] = useState(false);
  const [vocabularyDueAtVisit, setVocabularyDueAtVisit] = useState(0);
  const [revealedVocabulary, setRevealedVocabulary] = useState<Record<string, boolean>>({});

  // Save targeted vocabulary fields without optimistic mutation. Queue execution
  // starts from the latest state; successful fields also survive older autosaves.
  const commitVocabularyFields = useCallback(
    (
      prepare: (next: StudyState) => CommitFieldTarget[] | null,
      options?: { onError?: (message: string) => void },
    ): Promise<boolean> => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      const generation = ++saveGeneration.current;
      const opSeq = beginSaveOp();
      setSaveStatus('saving');
      pendingAutomaticSave.current = null;
      const operation = saveQueue.current
        .catch(() => {})
        .then(async () => {
          try {
            if (
              !alive.current ||
              accountId() !== owner ||
              epoch !== loadEpoch.current ||
              completingAttempt.current
            ) {
              return false;
            }
            try {
              await ensureAccountModule('vocabulary');
            } catch {
              if (
                alive.current &&
                accountId() === owner &&
                epoch === loadEpoch.current &&
                generation === saveGeneration.current
              ) {
                setSaveStatus('failed');
                setSaveFailed(!options?.onError);
                saveFeedback(options)('Your vocabulary could not load. Retry saving.');
              }
              return false;
            }
            if (
              !alive.current ||
              accountId() !== owner ||
              epoch !== loadEpoch.current ||
              completingAttempt.current
            ) {
              return false;
            }
            const vocabKeys: VocabularyFieldCollectionKey[] = [
              'vocabulary',
              'vocabularyStates',
              'wordbookProgress',
            ];
            const extraKeys: Array<keyof StudyState> = [
              ...committedVocabularyFields.current.map(c => c.key),
              ...committedVocabularyImports.current.map(c => c.key),
              ...(committedPlanChanges.current.length > 0
                ? (['plans', 'activePlanId', 'settings'] as const)
                : []),
              ...(committedStudySettings.current.length > 0 ||
              committedVocabularyPreferences.current.length > 0
                ? (['settings', 'plans', 'activePlanId'] as const)
                : []),
              ...(committedExamExpansions.current.length > 0
                ? (['examAttempts', 'plans'] as const)
                : []),
            ];
            const before = cloneCollections(stateRef.current, [...new Set([...vocabKeys, ...extraKeys])]);
            applyCommittedVocabulary(before, owner);
            const next = cloneCollections(before, vocabKeys);
            const targets = prepare(next);
            if (!targets) {
              setSaveStatus('failed');
              setSaveFailed(!options?.onError);
              saveFeedback(options)('This vocabulary entry is unavailable. Reload it and retry.');
              return false;
            }
            const beforeRecord = before as unknown as Record<
              string,
              Array<Record<string, unknown> & { id: string }>
            >;
            const nextRecord = next as unknown as Record<
              string,
              Array<Record<string, unknown> & { id: string }>
            >;
            const changes: Omit<CommittedVocabularyField, 'commitSeq'>[] = targets.flatMap(
              ({ key, id, fields }) => {
                const prior = beforeRecord[key]?.find(row => row.id === id);
                const after = nextRecord[key]?.find(row => row.id === id);
                if (!after) return [];
                return [
                  {
                    owner,
                    key,
                    id,
                    seed: structuredClone(after) as CommittedVocabularyField['seed'],
                    before: Object.fromEntries(
                      fields.map(field => [field, JSON.stringify(prior?.[field])]),
                    ),
                    after: Object.fromEntries(
                      fields.map(field => [field, structuredClone(after[field])]),
                    ),
                  },
                ];
              },
            );
            let saved = false;
            const targetCollections = [...new Set(targets.map(target => target.key))];
            const ready = readySaveCollections();
            const collections = targetCollections.filter(key => !ready || ready.includes(key));
            try {
              saved = await saveState(next, saveFeedback(options), { collections });
            } catch {
              saved = false;
            }
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            if (generation === saveGeneration.current) {
              setSaveFailed(!saved && !options?.onError);
              setSaveStatus(saved ? 'saved' : 'failed');
            }
            if (saved) {
              acknowledgeSaved(next, collections);
              const commitSeq = nextEnqueueSeq.current;
              committedVocabularyFields.current.push(...changes.map(c => ({ ...c, commitSeq })));
              const appliedKeys = [...new Set(changes.map(c => c.key))];
              const current = cloneCollections(stateRef.current, appliedKeys);
              applyCommittedVocabulary(current, owner);
              stateRef.current = current;
              setState(current);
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
      committedExamExpansions,
      committedPlanChanges,
      committedStudySettings,
      committedVocabularyFields,
      committedVocabularyImports,
      committedVocabularyPreferences,
      completingAttempt,
      endSaveOp,
      ensureAccountModule,
      loadEpoch,
      nextEnqueueSeq,
      pendingAutomaticSave,
      readySaveCollections,
      saveFeedback,
      saveGeneration,
      saveQueue,
      setSaveFailed,
      setSaveStatus,
      setState,
      stateRef,
    ],
  );

  const saveVocabularyLearning = useCallback(
    (
      bookId: string,
      unitId: string,
      learning: NonNullable<VocabularyStore['wordbookProgress'][number]['learning']>,
      options?: { onError?: (message: string) => void },
    ) => {
      const frozen = structuredClone(learning);
      return commitVocabularyFields(next => {
        let row = next.wordbookProgress.find(
          item => item.bookId === bookId && item.unitId === unitId,
        );
        if (!row) {
          row = {
            id: `learning:${JSON.stringify([bookId, unitId])}`,
            bookId,
            unitId,
            completedEntryIds: [],
            status: 'in_progress',
            updatedAt: frozen.updatedAt,
          };
          next.wordbookProgress.push(row);
        }
        row.learning = frozen;
        row.updatedAt = frozen.updatedAt;
        return [{ key: 'wordbookProgress', id: row.id, fields: ['learning', 'updatedAt'] }];
      }, options);
    },
    [commitVocabularyFields],
  );

  const saveVocabularyStatus = useCallback(
    async (
      entryId: string,
      senseId: string | undefined,
      status: VocabularyStatus | 'automatic',
      sourceEntry?: AddVocabularyInput,
      options?: { onError?: (message: string) => void },
    ) => {
      const { addVocabularyItem: addItem, normalizeAnswer: normAnswer, setVocabularyManualStatus: setManual } =
        await import('./fieldbookVocabulary');
      return commitVocabularyFields(next => {
        const stored = sourceEntry
          ? addItem(next, sourceEntry).item
          : next.vocabulary.find(row => row.id === entryId);
        const requestedSense = sourceEntry?.senses?.find(sense => sense.id === senseId);
        const canonicalSense =
          stored?.senses.find(sense => sense.id === senseId) ||
          (requestedSense &&
            stored?.senses.find(
              sense =>
                normAnswer(sense.definition) === normAnswer(requestedSense.definition) &&
                normAnswer(sense.pos) === normAnswer(requestedSense.pos),
            ));
        if (!stored || !canonicalSense) return null;
        const learning = setManual(next, stored.id, status, canonicalSense.id);
        if (!learning) return null;
        const targets: CommitFieldTarget[] = [
          {
            key: 'vocabularyStates',
            id: learning.id,
            fields: ['manualStatus', 'statusSource', 'updatedAt'],
          },
        ];
        if (sourceEntry) {
          targets.push({ key: 'vocabulary', id: stored.id, fields: ['senses', 'sources', 'updatedAt'] });
        }
        return targets;
      }, options);
    },
    [commitVocabularyFields],
  );

  const saveVocabularyEntry = useCallback(
    async (input: AddVocabularyInput, options?: { onError?: (message: string) => void }) => {
      const frozen = structuredClone(input);
      const { addVocabularyItem: addItem } = await import('./fieldbookVocabulary');
      return commitVocabularyFields(next => {
        const result = addItem(next, frozen);
        if (!result.item) return null;
        return [
          { key: 'vocabulary', id: result.item.id, fields: ['senses', 'sources', 'updatedAt'] },
          ...next.vocabularyStates
            .filter(row => row.entryId === result.item!.id)
            .map(row => ({ key: 'vocabularyStates' as const, id: row.id, fields: [] })),
        ];
      }, options);
    },
    [commitVocabularyFields],
  );

  const collectVocabularyEntry = useCallback(
    async (
      input: VocabularyCollectionChoice,
      options?: { onError?: (message: string) => void },
    ) => {
      const frozen = structuredClone(input);
      const { collectVocabularyChoice: collectChoice } = await import('./fieldbookVocabulary');
      return commitVocabularyFields(next => {
        const existingStates = new Set(next.vocabularyStates.map(row => row.id));
        const result = collectChoice(next, frozen);
        if (!result.item) return null;
        return [
          {
            key: 'vocabulary',
            id: result.item.id,
            fields: ['senses', 'sources', 'tags', 'meaning', 'example', 'enrichmentPending', 'updatedAt'],
          },
          ...next.vocabularyStates
            .filter(row => row.entryId === result.item!.id && !existingStates.has(row.id))
            .map(row => ({ key: 'vocabularyStates' as const, id: row.id, fields: [] })),
        ];
      }, options);
    },
    [commitVocabularyFields],
  );

  const saveVocabularyStatuses = useCallback(
    async (
      ids: Iterable<string>,
      status: VocabularyStatus | 'automatic',
      options?: { onError?: (message: string) => void },
    ) => {
      const selected = [...ids];
      const { setVocabularyManualStatus: setManual } = await import('./fieldbookVocabulary');
      return commitVocabularyFields(
        next =>
          selected.flatMap(id => {
            const entry = next.vocabulary.find(item => item.id === id);
            return (entry?.senses || []).flatMap(sense => {
              const learning = setManual(next, id, status, sense.id);
              return learning
                ? [
                    {
                      key: 'vocabularyStates' as const,
                      id: learning.id,
                      fields: ['manualStatus', 'statusSource', 'updatedAt'],
                    },
                  ]
                : [];
            });
          }),
        options,
      );
    },
    [commitVocabularyFields],
  );

  const persistVocabularyImport = useCallback(
    (
      draft: StudyState | VocabularyStore,
      batchId: string,
      options?: { onError?: (message: string) => void },
    ): Promise<boolean> => {
      const owner = accountId();
      const epoch = loadEpoch.current;
      const before = cloneCollections(stateRef.current, vocabularyLists);
      const frozen = cloneCollections(draft as StudyState, vocabularyLists);
      const opSeq = beginSaveOp();
      setSaveStatus('saving');
      pendingAutomaticSave.current = null;
      const operation = saveQueue.current
        .catch(() => {})
        .then(async () => {
          try {
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            applyCommittedVocabulary(frozen, owner);
            const saved = await saveVocabularyImport(frozen, batchId, saveFeedback(options));
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            if (alive.current && accountId() === owner) {
              setSaveFailed(!saved && !options?.onError);
              setSaveStatus(saved ? 'saved' : 'failed');
              if (saved) {
                const commitSeq = nextEnqueueSeq.current;
                const beforeRecord = before as unknown as Record<
                  string,
                  Array<Record<string, unknown> & { id: string }>
                >;
                const frozenRecord = frozen as unknown as Record<
                  string,
                  Array<Record<string, unknown> & { id: string }>
                >;
                vocabularyLists.forEach(key => {
                  const prior = new Map(
                    (beforeRecord[key] || []).map(row => [row.id, JSON.stringify(row)]),
                  );
                  frozenRecord[key].forEach(row => {
                    if (prior.get(row.id) !== JSON.stringify(row)) {
                      committedVocabularyImports.current.push({
                        owner,
                        key,
                        before: prior.get(row.id),
                        after: structuredClone(row),
                        commitSeq,
                      });
                    }
                  });
                });
                const next = cloneCollections(stateRef.current, vocabularyLists);
                applyCommittedVocabulary(next, owner);
                stateRef.current = next;
                setState(next);
              }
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
      alive,
      applyCommittedVocabulary,
      beginSaveOp,
      committedVocabularyImports,
      endSaveOp,
      loadEpoch,
      nextEnqueueSeq,
      pendingAutomaticSave,
      saveFeedback,
      saveQueue,
      setSaveFailed,
      setSaveStatus,
      setState,
      stateRef,
    ],
  );

  const persistVocabularySession = useCallback(
    (
      draft: StudyState | VocabularyStore,
      sessionId: string,
      options?: {
        onError?: (message: string) => void;
        onResult?: (outcome: VocabularySubmissionOutcome) => void;
      },
    ): Promise<boolean> => {
      const owner = accountId();
      const keys: VocabularyImportCollectionKey[] = [...vocabularyLists, 'vocabularySessions'];
      const before = cloneCollections(stateRef.current, keys);
      const frozen = cloneCollections(draft as StudyState, keys);
      const epoch = loadEpoch.current;
      const generation = ++saveGeneration.current;
      const opSeq = beginSaveOp();
      setSaveStatus('saving');
      pendingAutomaticSave.current = null;
      const operation = saveQueue.current
        .catch(() => {})
        .then(async () => {
          try {
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            applyCommittedVocabulary(frozen, owner);
            let saved = false;
            try {
              saved = await saveVocabularySession(frozen, sessionId, saveFeedback(options));
            } catch {
              saved = false;
            }
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            if (alive.current && accountId() === owner) {
              if (generation === saveGeneration.current) {
                setSaveFailed(!saved && !options?.onError);
                setSaveStatus(saved ? 'saved' : 'failed');
              }
              if (saved) {
                const commitSeq = nextEnqueueSeq.current;
                const beforeRecord = before as unknown as Record<
                  string,
                  Array<Record<string, unknown> & { id: string }>
                >;
                const frozenRecord = frozen as unknown as Record<
                  string,
                  Array<Record<string, unknown> & { id: string }>
                >;
                keys.forEach(key => {
                  const previous = new Map(
                    (beforeRecord[key] || []).map(row => [row.id, JSON.stringify(row)]),
                  );
                  (frozenRecord[key] || []).forEach(row => {
                    if (previous.get(row.id) !== JSON.stringify(row)) {
                      committedVocabularyImports.current.push({
                        owner,
                        key,
                        before: previous.get(row.id),
                        after: structuredClone(row),
                        commitSeq,
                      });
                    }
                  });
                });
                const next = cloneCollections(stateRef.current, keys);
                applyCommittedVocabulary(next, owner);
                stateRef.current = next;
                setState(next);
              }
            }
            return saved;
          } finally {
            endSaveOp(opSeq);
          }
        });
      saveQueue.current = operation;
      // Queue the plan write only after this operation settles. Awaiting a write
      // inside its own saveQueue would deadlock. A session RPC replay is safe if
      // the practice saved but the following plan write needs another attempt.
      return operation.then(async saved => {
        if (!saved || !alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
        const { vocabularyTaskSubmissionOutcome } = await import('./fieldbookVocabulary');
        if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
        const session = frozen.vocabularySessions?.find(row => row.id === sessionId);
        if (!session) return false;
        const outcome = vocabularyTaskSubmissionOutcome(stateRef.current, session);
        if (session?.planId) {
          if (outcome.taskStatus !== 'completed') {
            options?.onResult?.(outcome);
            return true;
          }
          let completed = false;
          let planFeedback = '';
          try {
            completed = await mutatePlans(draftState => { completeVocabularyPlan(draftState, session); }, {
              onError: message => {
                planFeedback = message;
              },
            });
          } catch {
            /* Keep the prepared session available for retry. */
          }
          if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
          if (
            !completed &&
            (planningErrorCodeRef.current === 'PLANNING_CONFLICT' ||
              /changed on another device|baseline conflict|refresh.*preview/i.test(planFeedback))
          ) {
            try {
              await refreshPlanningState();
              if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
              const latestOutcome = vocabularyTaskSubmissionOutcome(stateRef.current, session);
              if (['already-completed', 'changed', 'requirements-unmet'].includes(latestOutcome.taskStatus)) {
                options?.onResult?.(latestOutcome);
                setSaveFailed(false);
                setSaveStatus('saved');
                return true;
              }
              // Another part of the schedule changed. This task is still open, so finish it on the latest schedule.
              if (latestOutcome.taskStatus === 'completed') {
                planFeedback = '';
                try {
                  completed = await mutatePlans(
                    draftState => { completeVocabularyPlan(draftState, session); },
                    {
                      onError: message => {
                        planFeedback = message;
                      },
                    },
                  );
                } catch {
                  /* Fall through to the explicit retry state. */
                }
                if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
                const settled = stateRef.current.plans.find(row => row.id === session.planId);
                if (!completed && settled?.status === 'completed' && settled.linkedSessionId === session.id) {
                  completed = true;
                }
              }
            } catch {
              /* Keep the same session for an explicit retry when refresh is unavailable. */
            }
          }
          if (!completed) {
            options?.onResult?.({
              ...outcome,
              taskStatus: 'retry',
              message:
                'Learning saved. The task update failed; retry this same submission to update the task.',
            });
            saveFeedback(options)(
              'Your review is saved, but the task status could not be saved. Retry submission to finish updating the task.',
            );
            setSaveFailed(!options?.onError);
            setSaveStatus('failed');
            return false;
          }
        }
        options?.onResult?.(outcome);
        if (readVocabularyDraft(owner)?.id === sessionId) clearVocabularyDraft(owner);
        return true;
      });
    },
    [
      alive,
      applyCommittedVocabulary,
      beginSaveOp,
      committedVocabularyImports,
      endSaveOp,
      loadEpoch,
      mutatePlans,
      nextEnqueueSeq,
      pendingAutomaticSave,
      planningErrorCodeRef,
      refreshPlanningState,
      saveFeedback,
      saveGeneration,
      saveQueue,
      setSaveFailed,
      setSaveStatus,
      setState,
      stateRef,
    ],
  );

  const saveVocabularyPreferences = useCallback(
    async (input?: Partial<VocabularyPreferences>): Promise<boolean> => {
      studySettingsErrorRef.current = '';
      studySettingsErrorCodeRef.current = null;
      setStudySettingsError('');
      const owner = accountId();
      const changes = structuredClone(input || {});
      const epoch = loadEpoch.current;
      const generation = ++saveGeneration.current;
      const opSeq = beginSaveOp();
      setSaveStatus('saving');
      pendingAutomaticSave.current = null;
      const operation = saveQueue.current
        .catch(() => {})
        .then(async (): Promise<boolean> => {
          try {
            if (!alive.current || accountId() !== owner || epoch !== loadEpoch.current) return false;
            const current = cloneCollections(stateRef.current, ['settings']);
            applyCommittedVocabulary(current, owner);
            const preferences = normalizeVocabularyPreferences({
              ...current.settings.vocabulary,
              ...changes,
            });
            current.settings.vocabulary = preferences;
            const previousPreferences = JSON.stringify(stateRef.current.settings.vocabulary);
            const collections = ['profile'] as const;
            let saved = false;
            let capturedDetail: SaveErrorDetail | null = null;
            let capturedMessage = '';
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
                  collections: [...collections],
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
            if (alive.current && accountId() === owner) {
              if (generation === saveGeneration.current) {
                setSaveFailed(false);
                setSaveStatus(saved ? 'saved' : 'failed');
              }
              if (saved) {
                committedVocabularyPreferences.current.push({
                  owner,
                  before: previousPreferences,
                  after: structuredClone(preferences),
                  commitSeq: nextEnqueueSeq.current,
                });
                const next = cloneCollections(stateRef.current, ['settings']);
                next.settings.vocabulary = preferences;
                stateRef.current = next;
                setState(next);
              }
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
      alive,
      applyCommittedVocabulary,
      beginSaveOp,
      committedVocabularyPreferences,
      endSaveOp,
      loadEpoch,
      nextEnqueueSeq,
      pendingAutomaticSave,
      saveGeneration,
      saveQueue,
      setSaveFailed,
      setSaveStatus,
      setState,
      setStudySettingsError,
      stateRef,
      studySettingsErrorCodeRef,
      studySettingsErrorRef,
    ],
  );

  return {
    persistVocabularyImport,
    persistVocabularySession,
    saveVocabularyLearning,
    saveVocabularyStatus,
    saveVocabularyStatuses,
    saveVocabularyEntry,
    collectVocabularyEntry,
    saveVocabularyPreferences,
    vocabularyDueOnly,
    setVocabularyDueOnly,
    vocabularyDueAtVisit,
    setVocabularyDueAtVisit,
    revealedVocabulary,
    setRevealedVocabulary,
  };
}

export type FieldbookVocabularyActions = ReturnType<typeof useFieldbookVocabularyActions>;
