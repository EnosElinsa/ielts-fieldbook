import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement as h } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { emptyState } from '../../src/domain/state';
import { speakingPrompts } from '../../src/domain/speaking';
import { SaveModal } from '../../src/features/modals/SaveModal';
import { StoryModal } from '../../src/features/modals/StoryModal';
import { ExamBankPage } from '../../src/features/exam/ExamBankPage';
import { WritingDeskPage } from '../../src/features/writing/WritingDeskPage';
import { SpeakingTopicPage } from '../../src/features/speaking/SpeakingTopicPage';
import { StoriesPage } from '../../src/features/speaking/StoriesPage';
import { SpeakingDeskPage } from '../../src/features/speaking/SpeakingDeskPage';
import { IntensiveWorkbenchPage } from '../../src/features/exam/IntensiveWorkbenchPage';
import { ReviewPage } from '../../src/features/review/ReviewPage';
import { navigateWithPracticeGuard } from '../../src/lib/practiceNavigation';

type Phase1dStory = { id: string; title: string; event: string; tags: string[]; topicIds: string[] };
type Phase1dError = { id: string; code: string; text: string; sourceAssessmentId?: string; date?: string; reviewCount?: number; lastReviewedAt?: string };
type Phase1dState = Record<string, unknown> & {
  questions: { id: string; type: string; name: string; prompt: string; format: string; source: string }[];
  speakingTopics: { id: string; part: number; title: string; questions?: string[]; cueCard?: string; bullets?: string[]; part3?: string[] }[];
  stories: Phase1dStory[];
  intensiveSessions: Record<string, unknown>[];
  sessions: Record<string, unknown>[];
  assessments: Record<string, unknown>[];
  errors: Phase1dError[];
  plans: Record<string, unknown>[];
  settings: ReturnType<typeof emptyState>['settings'];
};
type Phase1dFbMock = {
  modal: string | null;
  pendingAttempt: Record<string, unknown> | null;
  state: Phase1dState;
  stateRef: { current: Phase1dState };
  selectedQuestion: Phase1dState['questions'][number];
  selectedTopic: Phase1dState['speakingTopics'][number];
  deskPart: string;
  questionIndex: number;
  setQuestionIndex: ReturnType<typeof vi.fn>;
  currentDeskMode: () => string;
  writingDraft: () => string;
  speakingDraft: () => { transcript: string; notes: string; parentSessionId: null; targetErrorIds: string[] };
  draftSaveStatus: () => string;
  wordCount: (t: string) => number;
  setWritingDraft: ReturnType<typeof vi.fn>;
  setSpeakingDraft: ReturnType<typeof vi.fn>;
  scheduleDraftPersist: ReturnType<typeof vi.fn>;
  flushDraftPersist: ReturnType<typeof vi.fn>;
  chooseQuestion: ReturnType<typeof vi.fn>;
  selectWritingQuestion: () => Phase1dState['questions'][number];
  setSelectedTopicId: ReturnType<typeof vi.fn>;
  setPendingAttempt: ReturnType<typeof vi.fn>;
  setEditingStoryId: ReturnType<typeof vi.fn>;
  setStoryPresetTopicIds: ReturnType<typeof vi.fn>;
  openModal: ReturnType<typeof vi.fn>;
  closeModal: ReturnType<typeof vi.fn>;
  saveAttempt: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
  setState: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  addStory: ReturnType<typeof vi.fn>;
  updateStory: ReturnType<typeof vi.fn>;
  removeStory: ReturnType<typeof vi.fn>;
  completeStoriesPlan: ReturnType<typeof vi.fn>;
  startSpeakingPractice: ReturnType<typeof vi.fn>;
  ensureAccountModule: ReturnType<typeof vi.fn>;
  ensureSpeakingSample: ReturnType<typeof vi.fn>;
  ensurePlanningRows: ReturnType<typeof vi.fn>;
  refreshPlanningState: ReturnType<typeof vi.fn>;
  reviewError: ReturnType<typeof vi.fn>;
  resolveError: ReturnType<typeof vi.fn>;
  completeReview: ReturnType<typeof vi.fn>;
  setViewedSession: ReturnType<typeof vi.fn>;
  openFeedbackImport: ReturnType<typeof vi.fn>;
  startTargetedPractice: ReturnType<typeof vi.fn>;
  buildAssessmentRequest: ReturnType<typeof vi.fn>;
  downloadFile: ReturnType<typeof vi.fn>;
  setChecklistToastNeeded: ReturnType<typeof vi.fn>;
  setSelectedQuestionId: ReturnType<typeof vi.fn>;
  storyPresetTopicIds?: string[];
};

const mocks = vi.hoisted(() => ({
  fb: null as unknown as Phase1dFbMock,
  owner: 'owner-1' as string | null,
  catalog: {
    schemaVersion: 1,
    papers: [{ id: 'paper', book: 8, test: 1, title: 'Cambridge 8 Test 1', provenance: { sourceUrl: 'u', sourceVersion: '1', fetchedAt: '', contentHash: 'h', authorization: 'owned' } }],
    sections: [
      {
        id: 'sec-1',
        paperId: 'paper',
        skill: 'reading',
        part: 1,
        title: 'City Garden',
        questionTypes: ['gap'],
        questionCount: 1,
        sentences: [],
        status: 'ready',
        provenance: { sourceUrl: 'u', sourceVersion: '1', fetchedAt: '', contentHash: 'h', authorization: 'owned' },
      },
      {
        id: 'listening-sec-1',
        paperId: 'paper',
        skill: 'listening',
        part: 1,
        title: 'Train Station',
        questionTypes: ['gap'],
        questionCount: 1,
        sentences: [{ id: 's1', text: 'Train leaves at nine.', start: 0, end: 3, alignment: 'source' }],
        status: 'ready',
        assetId: 'audio-1',
        provenance: { sourceUrl: 'u', sourceVersion: '1', fetchedAt: '', contentHash: 'h', authorization: 'owned' },
      },
    ],
    passages: [],
    questions: [],
    assets: [{ id: 'audio-1', paperId: 'paper', kind: 'audio', storagePath: 'a.mp3', sourceUrl: '/a.mp3', provenance: { sourceUrl: 'u', sourceVersion: '1', fetchedAt: '', contentHash: 'h', authorization: 'owned' } }],
  } as unknown as Awaited<ReturnType<typeof import('../../src/storage/examCatalog').loadExamCatalog>>,
  writePendingAudio: vi.fn(async (..._args: unknown[]) => true),
  readPendingAudio: vi.fn(async (..._args: unknown[]) => null as Blob | null),
  deletePendingAudio: vi.fn(async (..._args: unknown[]) => true),
  putAudio: vi.fn(async (..._args: unknown[]) => undefined),
}));

vi.mock('../../src/context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../src/storage/remote', () => ({ accountId: () => mocks.owner }));
vi.mock('../../src/storage/pendingAudio', () => ({
  writePendingAudio: (...args: unknown[]) => mocks.writePendingAudio(...args),
  readPendingAudio: (...args: unknown[]) => mocks.readPendingAudio(...args),
  deletePendingAudio: (...args: unknown[]) => mocks.deletePendingAudio(...args),
}));
vi.mock('../../src/storage/audio', () => ({ putAudio: (...args: unknown[]) => mocks.putAudio(...args), getAudio: async () => null }));
vi.mock('../../src/storage/examCatalog', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/storage/examCatalog')>(),
  loadExamCatalog: vi.fn(async () => mocks.catalog),
  loadExamSections: vi.fn(async () => mocks.catalog),
  resolveExamAsset: vi.fn(async () => '/audio.mp3'),
}));
vi.mock('../../src/components/SessionAudioPlayer', () => ({
  RecordingPlayer: () => h('div', null, 'Recording player'),
  SessionAudioPlayer: () => h('div', null, 'Saved recording player'),
}));
vi.mock('../../src/features/exam/IntensiveAudio', () => ({
  IntensiveAudio: () => h('button', { type: 'button' }, 'Play sentence'),
}));

beforeEach(() => {
  mocks.owner = 'owner-1';
  mocks.writePendingAudio.mockReset().mockResolvedValue(true);
  mocks.readPendingAudio.mockReset().mockResolvedValue(null);
  mocks.deletePendingAudio.mockReset().mockResolvedValue(true);
  mocks.putAudio.mockReset().mockResolvedValue(undefined);
  sessionStorage.clear();
  localStorage.clear();

  const state = {
    ...emptyState(),
    questions: [
      { id: 'q1', type: '2', name: 'Question 1', prompt: 'Prompt 1', format: 'Essay', source: '' },
      { id: 'q2', type: '2', name: 'Question 2', prompt: 'Prompt 2', format: 'Essay', source: '' },
    ],
    speakingTopics: [
      { id: 'p1', part: 1, title: 'Home', questions: ['Where do you live?', 'What do you like?'] },
      { id: 'p2', part: 2, title: 'Journey', cueCard: 'Describe a journey.', bullets: ['Where'], part3: ['Why travel?'] },
      { id: 'p2b', part: 2, title: 'Book', cueCard: 'Describe a book.', bullets: ['Title'], part3: ['Why read?'] },
    ],
    stories: [{ id: 'st-1', title: 'Train trip', event: 'Long train.', tags: ['travel'], topicIds: [] }],
    intensiveSessions: [],
    sessions: [],
    assessments: [],
    errors: [],
    plans: [],
    settings: { ...emptyState().settings, favoriteExamSectionIds: [] },
  } as unknown as Phase1dState;
  mocks.fb = {
    modal: 'save',
    pendingAttempt: { skill: 'writing' },
    state,
    stateRef: { current: state },
    selectedQuestion: state.questions[0],
    selectedTopic: state.speakingTopics[0],
    deskPart: '1',
    questionIndex: 0,
    setQuestionIndex: vi.fn(),
    currentDeskMode: () => 'full',
    writingDraft: () => '',
    speakingDraft: () => ({ transcript: '', notes: '', parentSessionId: null, targetErrorIds: [] }),
    draftSaveStatus: () => 'saved',
    wordCount: (t: string) => t.trim().split(/\s+/).filter(Boolean).length,
    setWritingDraft: vi.fn(),
    setSpeakingDraft: vi.fn(),
    scheduleDraftPersist: vi.fn(),
    flushDraftPersist: vi.fn(() => null),
    chooseQuestion: vi.fn(),
    selectWritingQuestion: vi.fn(() => state.questions[1]),
    setSelectedTopicId: vi.fn(),
    setPendingAttempt: vi.fn(),
    setEditingStoryId: vi.fn(),
    setStoryPresetTopicIds: vi.fn(),
    openModal: vi.fn(),
    closeModal: vi.fn(),
    saveAttempt: vi.fn(async () => true),
    persistNow: vi.fn(async (draft?: Phase1dState) => {
      if (draft) {
        mocks.fb.state = draft;
        mocks.fb.stateRef.current = draft;
      }
      return true;
    }),
    setState: vi.fn((next: Phase1dState) => {
      mocks.fb.state = next;
      mocks.fb.stateRef.current = next;
    }),
    toast: vi.fn(),
    addStory: vi.fn(),
    updateStory: vi.fn(),
    removeStory: vi.fn((draft: Phase1dState, id: string) => {
      draft.stories = (draft.stories || []).filter((s) => s.id !== id);
    }),
    completeStoriesPlan: vi.fn(),
    startSpeakingPractice: vi.fn(),
    ensureAccountModule: vi.fn(async () => undefined),
    ensureSpeakingSample: vi.fn(async () => null),
    ensurePlanningRows: vi.fn(async () => undefined),
    refreshPlanningState: vi.fn(async () => state),
    reviewError: vi.fn((draft: Phase1dState, id: string) => {
      const e = draft.errors.find((r) => r.id === id);
      if (e) e.reviewCount = (e.reviewCount || 0) + 1;
      return e;
    }),
    resolveError: vi.fn(),
    completeReview: vi.fn(),
    setViewedSession: vi.fn(),
    openFeedbackImport: vi.fn(),
    startTargetedPractice: vi.fn(),
    buildAssessmentRequest: vi.fn(() => ''),
    downloadFile: vi.fn(),
    setChecklistToastNeeded: vi.fn(),
    setSelectedQuestionId: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Phase 1D concurrency, modals, speaking/stories consistency, recorders, and review', () => {
  test('SaveModal clears pendingAttempt via unified dismiss and guards post-await updates across account switch', async () => {
    let finishSave!: (ok: boolean) => void;
    mocks.fb.saveAttempt.mockImplementationOnce(() => new Promise<boolean>(resolve => { finishSave = resolve; }));
    const user = userEvent.setup();
    render(h(SaveModal));

    await user.keyboard('{Escape}');
    expect(mocks.fb.setPendingAttempt).toHaveBeenCalledWith(null);
    expect(mocks.fb.closeModal).toHaveBeenCalledOnce();

    mocks.fb.setPendingAttempt.mockReset();
    mocks.fb.closeModal.mockReset();
    await user.click(screen.getByRole('button', { name: 'Save only' }));
    mocks.owner = 'owner-2';
    await act(async () => { finishSave(false); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('ExamBankPage toggleFavorite scopes persistence to profile and aborts error state on account switch', async () => {
    let finishPersist!: (ok: boolean) => void;
    mocks.fb.persistNow.mockImplementationOnce(() => new Promise<boolean>(resolve => { finishPersist = resolve; }));
    render(h(MemoryRouter, null, h(ExamBankPage, { skill: 'reading' })));
    const favButton = await screen.findByRole('button', { name: /Add favourite: City Garden/ });
    await userEvent.click(favButton);
    expect(mocks.fb.persistNow).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ collections: ['profile'] }));

    mocks.owner = 'owner-2';
    await act(async () => { finishPersist(false); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('WritingDeskPage calls flushDraftPersist before chooseQuestion when switching questions', async () => {
    const order: string[] = [];
    mocks.fb.flushDraftPersist.mockImplementation(() => { order.push('flush'); return null; });
    mocks.fb.chooseQuestion.mockImplementation(() => { order.push('choose'); });
    render(h(WritingDeskPage));
    await userEvent.click(screen.getByRole('button', { name: 'Another question' }));
    expect(order).toEqual(['flush', 'choose']);
  });

  test('SpeakingTopicPage avoids selectedTopic fallback on unknown :id, aligns Part 1 promptKey, and restricts stories to Part 2', async () => {
    const missing = render(
      h(
        MemoryRouter,
        { initialEntries: ['/speak/topics/unknown-id'] },
        h(Routes, null, h(Route, { path: '/speak/topics/:id', element: h(SpeakingTopicPage) })),
      ),
    );
    expect(screen.queryByText('Home')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to questions' })).toBeInTheDocument();
    missing.unmount();

    render(
      h(
        MemoryRouter,
        { initialEntries: ['/speak/topics/p1'] },
        h(Routes, null, h(Route, { path: '/speak/topics/:id', element: h(SpeakingTopicPage) })),
      ),
    );
    expect(screen.queryByRole('button', { name: 'Add to this topic' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Write one for this topic' })).not.toBeInTheDocument();

    const p1Prompt = speakingPrompts(mocks.fb.state.speakingTopics[0], '1')[0];
    fireEvent.change(screen.getByRole('textbox', { name: 'Topic notes' }), { target: { value: 'Part 1 note' } });
    expect(mocks.fb.setSpeakingDraft).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ promptKey: p1Prompt.promptKey, part: '1', notes: 'Part 1 note' }),
    );
  });

  test('StoryModal strips non-Part-2 topicIds before saving', async () => {
    mocks.fb.modal = 'story';
    mocks.fb.storyPresetTopicIds = ['p1', 'p2'];
    render(h(StoryModal));
    await userEvent.type(screen.getByLabelText('Title'), 'Only Part 2');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(mocks.fb.addStory).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ topicIds: ['p2'] }),
      expect.any(Object),
    );
  });

  test('StoryModal clears saving state and leaves Cancel and Save enabled if the account switches mid-save or when reopened', async () => {
    let finishPersist!: (ok: boolean) => void;
    mocks.fb.persistNow.mockImplementationOnce(() => new Promise<boolean>(resolve => { finishPersist = resolve; }));
    mocks.fb.modal = 'story';
    const view = render(h(StoryModal));

    await userEvent.type(screen.getByLabelText('Title'), 'Switched account story');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();

    mocks.owner = 'owner-2';
    await act(async () => { finishPersist(false); });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mocks.fb.closeModal).not.toHaveBeenCalled();

    mocks.fb.modal = null;
    view.rerender(h(StoryModal));
    mocks.fb.modal = 'story';
    view.rerender(h(StoryModal));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  test('StoriesPage delete uses lock, disables row while deleting, and rolls back with alert on failure', async () => {
    let finishPersist!: (ok: boolean) => void;
    mocks.fb.persistNow.mockImplementationOnce(() => new Promise<boolean>(resolve => { finishPersist = resolve; }));
    render(h(StoriesPage));
    await userEvent.click(screen.getByRole('button', { name: 'Delete Train trip' }));
    const confirmButton = await screen.findByRole('button', { name: 'Delete story' });
    await userEvent.click(confirmButton);
    expect(screen.getByRole('button', { name: 'Delete Train trip' })).toBeDisabled();

    await act(async () => { finishPersist(false); });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(mocks.fb.state.stories).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Delete Train trip' })).toBeEnabled();
  });

  test('SpeakingDeskPage starts MediaRecorder with 1000ms timeslice, excludes current topic in randomTopic, and alerts on writePendingAudio failure', async () => {
    const startSpy = vi.fn(function (this: { state: string }) { this.state = 'recording'; });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
    vi.stubGlobal('MediaRecorder', class {
      state = 'inactive';
      mimeType = 'audio/mp4';
      ondataavailable: ((event: { data: Blob }) => void) | undefined;
      onstop: (() => void) | undefined;
      start = startSpy;
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/mp4' }) });
        this.onstop?.();
      }
    });
    URL.createObjectURL = vi.fn(() => 'blob:mp4');
    URL.revokeObjectURL = vi.fn();
    mocks.fb.selectedTopic = mocks.fb.state.speakingTopics[1];
    mocks.fb.deskPart = '2';
    mocks.writePendingAudio.mockResolvedValue(false);
    mocks.fb.persistNow.mockResolvedValue(true);

    render(h(SpeakingDeskPage));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    });
    expect(startSpy).toHaveBeenCalledWith(1000);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    });
    await waitFor(() => expect(mocks.writePendingAudio).toHaveBeenCalled());
    expect(mocks.fb.toast.mock.calls.flat().join(' ') + (screen.queryByRole('alert')?.textContent || '')).toMatch(/could not|space|recording/i);

    vi.spyOn(Math, 'random').mockReturnValue(0);
    await userEvent.click(screen.getByRole('button', { name: 'Another topic' }));
    const confirmChange = screen.queryByRole('button', { name: 'Change topic' });
    if (confirmChange) await userEvent.click(confirmChange);
    await waitFor(() => expect(mocks.fb.setSelectedTopicId).toHaveBeenCalledWith('p2b'));
  });

  test('IntensiveWorkbenchPage ShadowingRecorder uses 1000ms timeslice, audioFileExtension, writePendingAudio error alert, and departure guard', async () => {
    const startSpy = vi.fn(function (this: { state: string }) { this.state = 'recording'; });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
    vi.stubGlobal('MediaRecorder', class {
      state = 'inactive';
      mimeType = 'audio/mp4';
      ondataavailable: ((event: { data: Blob }) => void) | undefined;
      onstop: (() => void) | undefined;
      start = startSpy;
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['shadow'], { type: 'audio/mp4' }) });
        this.onstop?.();
      }
    });
    URL.createObjectURL = vi.fn(() => 'blob:shadow');
    URL.revokeObjectURL = vi.fn();
    mocks.fb.state.intensiveSessions = [{
      id: 'is-1',
      sectionId: 'listening-sec-1',
      sentenceId: 's1',
      stage: 4,
      gist: '',
      transcriptInput: 'Train leaves at nine.',
      replayCount: 1,
      listened: true,
      revealed: true,
      dictationResult: 'correct',
      errorReasons: [],
      speed: 1,
      loop: false,
      updatedAt: '2026-10-10T00:00:00Z',
    }];
    mocks.writePendingAudio.mockResolvedValue(false);

    render(
      h(MemoryRouter, { initialEntries: ['/listening/intensive/listening-sec-1?sentence=s1'] }, h(IntensiveWorkbenchPage, { sectionId: 'listening-sec-1' })),
    );
    const recordBtn = await screen.findByRole('button', { name: 'Record shadowing' });
    await act(async () => { fireEvent.click(recordBtn); });
    expect(startSpy).toHaveBeenCalledWith(1000);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop recording' })); });
    await waitFor(() => expect(screen.getByRole('link', { name: 'Download recording' })).toHaveAttribute('download', 'ielts-shadowing.m4a'));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    expect(navigateWithPracticeGuard('/today', vi.fn())).toBe(false);
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

    mocks.writePendingAudio.mockResolvedValue(true);
    await userEvent.click(screen.getByRole('button', { name: 'Save shadowing recording' }));
    await waitFor(() => expect(mocks.putAudio).toHaveBeenCalledWith(expect.any(String), expect.any(Blob), 'owner-1'));
  });

  test('ReviewPage classifies unlinked speaking errors, deduplicates review toasts, and omits missing dates', async () => {
    mocks.fb.state.assessments = [{ id: 'a-sp', skill: 'speaking', date: '2026-10-10T00:00:00Z' }];
    mocks.fb.state.errors = [
      { id: 'e-fc', code: 'FC-HES', text: 'Hesitation without session link' },
      { id: 'e-assess', code: 'LR-COL', text: 'Linked only to speaking assessment', sourceAssessmentId: 'a-sp', date: '2026-10-10T00:00:00Z' },
      { id: 'e-wr', code: 'TA-DATA', text: 'Writing data error' },
    ];
    mocks.fb.state.plans = [{
      id: 'rev-plan',
      kind: 'review',
      status: 'in_progress',
      startedAt: '2026-10-09T00:00:00Z',
      target: { type: 'error-review', errorIds: ['e-fc'] },
    }];
    mocks.fb.reviewError.mockImplementation((draft: Phase1dState, id: string) => {
      const e = draft.errors.find((row) => row.id === id);
      if (e) e.lastReviewedAt = new Date().toISOString();
      return e;
    });

    const view = render(
      h(
        MemoryRouter,
        { initialEntries: ['/review?skill=speaking'] },
        h(Routes, null, h(Route, { path: '/review', element: h(ReviewPage) })),
      ),
    );
    expect(screen.getByText(/Hesitation without session link/)).toBeInTheDocument();
    expect(screen.getByText(/Linked only to speaking assessment/)).toBeInTheDocument();
    expect(screen.queryByText(/Writing data error/)).not.toBeInTheDocument();

    const rowMeta = within(screen.getByText(/Hesitation without session link/).closest('li')!).getByText(/Reviewed 0/).parentElement!;
    expect(rowMeta.textContent?.trim()).toBe('Reviewed 0');

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More actions for FC-HES' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Review once' }));
    expect(mocks.fb.toast).not.toHaveBeenCalledWith('Review saved.');

    view.unmount();
    render(
      h(
        MemoryRouter,
        { initialEntries: ['/review?skill=writing'] },
        h(Routes, null, h(Route, { path: '/review', element: h(ReviewPage) })),
      ),
    );
    expect(screen.getByText(/Writing data error/)).toBeInTheDocument();
    expect(screen.queryByText(/Hesitation without session link/)).not.toBeInTheDocument();
  });
});
