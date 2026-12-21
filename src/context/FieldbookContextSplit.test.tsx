import { useEffect, useState } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import * as FieldbookModule from './FieldbookContext';
import { TaskCollection } from '../features/planning/TaskCollection';
import { emptyState, type StudyState } from '../domain/state';
import type { StudyPlan } from '../domain/plans';

const readyStatuses = Object.fromEntries([
  'sessions', 'assessments', 'errors', 'plans', 'stories', 'drafts', 'profile', 'lexicon',
  'vocabulary', 'vocabularyStates', 'vocabularyEvidence', 'vocabularyReviews',
  'vocabularyActivities', 'wordbookProgress', 'wordbookEnrollments',
  'vocabularyImportBatches', 'vocabularySessions', 'examAttempts',
  'intensiveSessions', 'examAnnotations',
].map(key => [key, 'ready']));

vi.mock('../lib/supabase', () => ({
  supabaseConfigured: () => false,
  getSupabase: () => { throw new Error('offline'); },
}));

vi.mock('../storage', async importOriginal => {
  const actual = await importOriginal<typeof import('../storage')>();
  return {
    ...actual,
    hydrateState: vi.fn(async () => emptyState()),
    saveState: vi.fn(async () => true),
    ensureAccountModule: vi.fn(async () => ({ data: { vocabulary: [], sessions: [], assessments: [], errors: [], stories: [], drafts: {}, planningEvidence: [] } })),
    getCollectionStatuses: vi.fn(() => ({ ...readyStatuses })),
  };
});

vi.mock('../storage/remote', async importOriginal => {
  const actual = await importOriginal<typeof import('../storage/remote')>();
  return {
    ...actual,
    loadPlanningRows: vi.fn(async () => ({ plans: [{ id: 'accepted-plan-1', status: 'pending', dateKey: '2026-12-08' }], rows: [] })),
    loadPlanningHistoryPage: vi.fn(async () => ({
      plans: [{
        id: 'history-loop-check',
        title: 'Completed historical overview',
        skill: 'writing',
        kind: '1',
        dateKey: '2026-11-10',
        status: 'completed',
        origin: 'manual',
        estimatedMinutes: 10,
      }],
      rows: [],
      total: 1,
      offset: 0,
      ids: null,
    })),
  };
});

afterEach(() => {
  cleanup();
});

test('split Fieldbook hooks isolate toast/modal/draft/sync updates from useFieldbookCore, keep plansRevision unchanged on draft edits, and preserve useFieldbook()', async () => {
  const mod = FieldbookModule as typeof FieldbookModule & {
    useFieldbookCore?: () => {
      state: unknown;
      booted: boolean;
      activeSkill: string;
      plansRevision: number;
      toast: (message: string) => void;
      openModal: (modal: string) => void;
      closeModal: () => void;
      setWritingDraft: (id: string, text: string, extra?: object) => void;
      mutatePlans: (mutate: (draft: StudyState) => void | Promise<void>) => Promise<boolean>;
    };
    useToast?: () => { toastMessage: string; toastVisible: boolean; toastRevision: number; toast: (message: string) => void };
    useModal?: () => { modal: string | null; openModal: (modal: string) => void; closeModal: () => void };
    useDraftStatus?: () => { draftStatuses: Record<string, string>; draftRevision: number };
    useSyncStatus?: () => { saveStatus: string; saveFailed: boolean; saveFailureMessage: string };
  };

  const { FieldbookProvider, useFieldbook, useFieldbookCore, useToast, useModal, useDraftStatus, useSyncStatus } = mod;

  expect(typeof useFieldbookCore).toBe('function');
  expect(typeof useToast).toBe('function');
  expect(typeof useModal).toBe('function');
  expect(typeof useDraftStatus).toBe('function');
  expect(typeof useSyncStatus).toBe('function');

  let coreRenders = 0;
  let toastRenders = 0;
  let modalRenders = 0;
  let draftStatusRenders = 0;
  let syncStatusRenders = 0;
  let latestCore!: ReturnType<NonNullable<typeof useFieldbookCore>>;
  let combined!: ReturnType<typeof useFieldbook>;

  function CoreReader() {
    coreRenders += 1;
    latestCore = useFieldbookCore!();
    return <output data-testid="core-state">{String(latestCore.booted)}:{latestCore.activeSkill}:{latestCore.plansRevision}</output>;
  }

  function ToastReader() {
    toastRenders += 1;
    const t = useToast!();
    return <output data-testid="toast-state">{t.toastRevision}:{t.toastMessage}</output>;
  }

  function ModalReader() {
    modalRenders += 1;
    const m = useModal!();
    return <output data-testid="modal-state">{m.modal || 'none'}</output>;
  }

  function DraftStatusReader() {
    draftStatusRenders += 1;
    const d = useDraftStatus!();
    return <output data-testid="draft-state">{d.draftRevision}:{Object.keys(d.draftStatuses).length}</output>;
  }

  function SyncStatusReader() {
    syncStatusRenders += 1;
    const s = useSyncStatus!();
    return <output data-testid="sync-state">{s.saveStatus}:{String(s.saveFailed)}</output>;
  }

  function CombinedReader() {
    combined = useFieldbook();
    return null;
  }

  render(
    <MemoryRouter>
      <FieldbookProvider>
        <CoreReader />
        <ToastReader />
        <ModalReader />
        <DraftStatusReader />
        <SyncStatusReader />
        <CombinedReader />
      </FieldbookProvider>
    </MemoryRouter>,
  );

  await act(async () => {
    await Promise.resolve();
  });

  const baseCore = coreRenders;
  const baseToast = toastRenders;
  const baseModal = modalRenders;
  const baseDraft = draftStatusRenders;
  const baseSync = syncStatusRenders;
  const initialPlansRevision = latestCore.plansRevision;

  // Toast update re-renders only ToastReader, not Core/Modal/Draft/Sync.
  act(() => {
    latestCore.toast('Copied prompt');
  });
  expect(screen.getByTestId('toast-state')).toHaveTextContent('1:Copied prompt');
  expect(toastRenders).toBeGreaterThan(baseToast);
  expect(coreRenders).toBe(baseCore);
  expect(modalRenders).toBe(baseModal);
  expect(draftStatusRenders).toBe(baseDraft);
  expect(syncStatusRenders).toBe(baseSync);

  // Modal open/close re-renders only ModalReader, not Core/Toast/Draft/Sync.
  const afterToast = toastRenders;
  act(() => {
    latestCore.openModal('save');
  });
  expect(screen.getByTestId('modal-state')).toHaveTextContent('save');
  expect(modalRenders).toBeGreaterThan(baseModal);
  expect(coreRenders).toBe(baseCore);
  expect(toastRenders).toBe(afterToast);
  expect(draftStatusRenders).toBe(baseDraft);
  expect(syncStatusRenders).toBe(baseSync);

  act(() => {
    latestCore.closeModal();
  });
  expect(screen.getByTestId('modal-state')).toHaveTextContent('none');
  expect(coreRenders).toBe(baseCore);

  // Draft keystroke keeps plansRevision unchanged.
  act(() => {
    latestCore.setWritingDraft('q-draft-1', 'Draft essay response');
  });
  expect(latestCore.plansRevision).toBe(initialPlansRevision);

  // Plan mutation increments plansRevision.
  await act(async () => {
    await latestCore.mutatePlans(draft => {
      draft.plans = [{ id: 'plan-1', status: 'pending', dateKey: '2026-12-08' } as StudyState['plans'][number]];
    });
  });
  expect(latestCore.plansRevision).toBeGreaterThan(initialPlansRevision);

  // Backward-compatible useFieldbook() still exposes state, toast, modal, and actions.
  expect(combined.booted).toBe(true);
  expect(typeof combined.toast).toBe('function');
  expect(typeof combined.persistNow).toBe('function');
  expect(typeof combined.ensureAccountModule).toBe('function');
  expect(combined.toastMessage).toBe('Copied prompt');
});

test('useModal() fallback to a useFieldbook() mock without storyPresetTopicIds keeps storyPresetTopicIds reference-stable across renders', async () => {
  vi.resetModules();
  const openModal = vi.fn();
  const closeModal = vi.fn();
  const setStoryPresetTopicIds = vi.fn();
  vi.doMock('./FieldbookContext', () => ({
    useFieldbook: () => ({
      modal: 'story',
      openModal,
      closeModal,
      setStoryPresetTopicIds,
    }),
  }));

  try {
    const { useModal } = await import('./ModalContext');
    const seenTopicIdArrays: string[][] = [];
    let effectRuns = 0;

    function StoryModalConsumer({ tick }: { tick: number }) {
      const modal = useModal();
      seenTopicIdArrays.push(modal.storyPresetTopicIds);
      useEffect(() => {
        effectRuns += 1;
      }, [modal.storyPresetTopicIds]);
      return <output data-testid="story-tick">{tick}:{modal.modal}</output>;
    }

    const view = render(<StoryModalConsumer tick={1} />);
    view.rerender(<StoryModalConsumer tick={2} />);
    view.rerender(<StoryModalConsumer tick={3} />);

    expect(seenTopicIdArrays).toHaveLength(3);
    expect(seenTopicIdArrays[0]).toEqual([]);
    expect(seenTopicIdArrays[1]).toBe(seenTopicIdArrays[0]);
    expect(seenTopicIdArrays[2]).toBe(seenTopicIdArrays[0]);
    expect(effectRuns).toBe(1);
  } finally {
    vi.doUnmock('./FieldbookContext');
    vi.resetModules();
  }
});

test('hasPreparedVocabularyScope([unloadedId]) returns false even when vocabularyAllPrepared is set, and queueSave does not mutate stateRef/live state in place during async commit rebase', async () => {
  const mod = FieldbookModule as typeof FieldbookModule & {
    useFieldbookCore?: () => {
      state: StudyState;
      booted: boolean;
      ensureAccountModule: (module: string, options?: { entryIds?: string[] }) => Promise<unknown>;
      ensurePlanningRows: (ids: string[]) => Promise<unknown>;
      hasPreparedVocabularyScope: (entryIds?: string[]) => boolean;
      persist: (mutate?: (draft: StudyState) => void, options?: { collections?: string[] }) => Promise<boolean>;
      persistNow: (next: StudyState, options?: { collections?: string[] }) => Promise<boolean>;
    };
  };

  let latestCore!: ReturnType<NonNullable<typeof mod.useFieldbookCore>>;
  function Harness() {
    latestCore = mod.useFieldbookCore!();
    return <output data-testid="plans-len">{latestCore.state.plans.length}</output>;
  }

  render(
    <MemoryRouter>
      <FieldbookProviderHarness>
        <Harness />
      </FieldbookProviderHarness>
    </MemoryRouter>,
  );

  await act(async () => {
    await Promise.resolve();
  });

  // 1. Load vocabulary without entryIds -> sets vocabularyAllPrepared = true.
  await act(async () => {
    await latestCore.ensureAccountModule('vocabulary');
  });
  expect(latestCore.hasPreparedVocabularyScope(undefined)).toBe(true);
  expect(latestCore.hasPreparedVocabularyScope([])).toBe(true);
  expect(latestCore.hasPreparedVocabularyScope(['unloaded-word-id'])).toBe(false);

  // 2. Populate acceptedPlanningRows, then run a scoped persist / persistNow while saveState is async.
  await act(async () => {
    await latestCore.ensurePlanningRows(['accepted-plan-1']);
  });
  expect(latestCore.state.plans.some(p => p.id === 'accepted-plan-1')).toBe(true);

  const storageMod = await import('../storage');
  let finishSave!: (ok: boolean) => void;
  vi.mocked(storageMod.saveState).mockImplementationOnce(() => new Promise<boolean>(resolve => { finishSave = resolve; }));

  const frozenPlans = Object.freeze([] as StudyState['plans']);
  const draft = {
    ...latestCore.state,
    plans: frozenPlans as StudyState['plans'],
    sessions: [...(latestCore.state.sessions || []), { id: 'scoped-session-1', skill: 'writing', date: '2026-12-08' }] as StudyState['sessions'],
  };
  const livePlansBefore = latestCore.state.plans;

  let savePromise!: Promise<boolean>;
  act(() => {
    savePromise = latestCore.persistNow(draft, { collections: ['sessions'] });
  });

  await vi.waitFor(() => {
    expect(typeof finishSave).toBe('function');
  });

  await act(async () => {
    finishSave(true);
    expect(await savePromise).toBe(true);
  });

  // Neither frozen draft.plans nor live state.plans was mutated in place by acceptedPlanningRows rebase.
  expect(frozenPlans).toHaveLength(0);
  expect(livePlansBefore.some(p => p.id === 'accepted-plan-1')).toBe(true);
});

function FieldbookProviderHarness({ children }: { children: import('react').ReactNode }) {
  const { FieldbookProvider } = FieldbookModule;
  return <FieldbookProvider>{children}</FieldbookProvider>;
}

test('TaskCollection history read through FieldbookProvider does not loop plansRevision -> loadPlanningHistoryPage', async () => {
  const remoteMod = await import('../storage/remote');
  vi.mocked(remoteMod.loadPlanningHistoryPage).mockClear();

  let latestCore!: { booted: boolean; plansRevision: number; state: { plans: StudyPlan[] } };
  let openHistory!: () => void;
  function HistoryHarness() {
    latestCore = (FieldbookModule as unknown as { useFieldbookCore: () => typeof latestCore }).useFieldbookCore();
    const [show, setShow] = useState(false);
    openHistory = () => setShow(true);
    return (
      <>
        <output data-testid="history-plans-rev">{latestCore.plansRevision}</output>
        {show ? <TaskCollection tasks={latestCore.state.plans} kind="history" renderTask={plan => <article>{plan.title}</article>} /> : null}
      </>
    );
  }

  render(
    <MemoryRouter initialEntries={['/planning']}>
      <FieldbookProviderHarness>
        <HistoryHarness />
      </FieldbookProviderHarness>
    </MemoryRouter>,
  );

  await vi.waitFor(() => expect(latestCore.booted).toBe(true));
  const revBefore = latestCore.plansRevision;
  act(() => {
    openHistory();
  });

  expect(await screen.findByText('Completed historical overview')).toBeInTheDocument();
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(remoteMod.loadPlanningHistoryPage).toHaveBeenCalledTimes(1);
  expect(latestCore.plansRevision).toBe(revBefore);
});
