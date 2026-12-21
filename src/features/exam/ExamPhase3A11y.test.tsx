import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { ExamAttempt, ExamCatalog, IntensiveSession } from '../../domain/exam/types';
import { createIntensiveSession } from '../../domain/exam/intensive';
import { ExamPracticePage } from './ExamPracticePage';
import { ExamReviewPage } from './ExamReviewPage';
import { IntensiveWorkbenchPage } from './IntensiveWorkbenchPage';
import { clearReadCache } from '../../lib/readCache';

type MockPhase3State = {
  examAttempts: Array<Partial<ExamAttempt>>;
  intensiveSessions: Array<Partial<IntensiveSession>>;
  settings: { favoriteExamSectionIds: string[] };
};

type MockPhase3Fieldbook = {
  state: MockPhase3State;
  stateRef: { current: MockPhase3State };
  setState: ReturnType<typeof vi.fn>;
  ensureAccountModule: ReturnType<typeof vi.fn>;
  ensurePlanningRows: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
};

const mocks = vi.hoisted(() => ({
  fb: null as unknown as MockPhase3Fieldbook,
  owner: 'one',
  catalog: null as unknown as ExamCatalog,
  recovery: new Map<string, unknown>(),
}));

vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../storage/remote', () => ({ accountId: () => mocks.owner }));
vi.mock('../../storage/examCatalog', async importOriginal => ({
  ...await importOriginal<typeof import('../../storage/examCatalog')>(),
  loadExamCatalog: vi.fn(async () => mocks.catalog),
  loadExamSections: async () => mocks.catalog,
  resolveExamAsset: async () => '/audio.mp3',
}));
vi.mock('../../storage/examRecovery', () => ({
  readExamRecovery: (owner: string, key: string) => mocks.recovery.get(`${owner}:${key}`),
  readExamRecoveries: (owner: string, scope: string) =>
    [...mocks.recovery]
      .filter(([key]) => key === `${owner}:${scope}` || key.startsWith(`${owner}:${scope}:`))
      .map(([, data]) => structuredClone(data)),
  writeExamRecovery: (owner: string, key: string, data: unknown) =>
    mocks.recovery.set(`${owner}:${key}`, structuredClone(data)),
  clearExamRecovery: (owner: string, key: string) => mocks.recovery.delete(`${owner}:${key}`),
}));
vi.mock('../../storage/audio', () => ({ putAudio: vi.fn().mockResolvedValue(undefined), getAudio: async () => null }));
vi.mock('../../storage/pendingAudio', () => ({
  readPendingAudio: async () => null,
  writePendingAudio: async () => true,
  deletePendingAudio: async () => true,
}));
vi.mock('../../components/SessionAudioPlayer', () => ({
  RecordingPlayer: () => <p>Recording preview</p>,
  SessionAudioPlayer: () => <p>Saved recording</p>,
}));
vi.mock('./IntensiveAudio', () => ({
  IntensiveAudio: () => <button type="button">Play sentence audio</button>,
}));

const provenance = {
  sourceUrl: 'https://example.org/source',
  sourceVersion: '1',
  fetchedAt: '2026-01-01',
  contentHash: 'hash',
  authorization: 'owned',
};

const baseCatalog: ExamCatalog = {
  schemaVersion: 1,
  papers: [{ id: 'paper', book: 8, test: 1, title: 'Cambridge 8 Test 1', provenance }],
  sections: [
    {
      id: 'section-1',
      paperId: 'paper',
      skill: 'reading',
      part: 1,
      title: 'The city garden',
      questionTypes: ['gap', 'true-false'],
      questionCount: 2,
      sentences: [],
      status: 'ready',
      provenance,
    },
    {
      id: 'section-2',
      paperId: 'paper',
      skill: 'reading',
      part: 2,
      title: 'The night sky',
      questionTypes: ['gap'],
      questionCount: 1,
      sentences: [],
      status: 'ready',
      provenance,
    },
    {
      id: 'section-3',
      paperId: 'paper',
      skill: 'reading',
      part: 3,
      title: 'Ocean currents',
      questionTypes: ['gap'],
      questionCount: 1,
      sentences: [],
      status: 'ready',
      provenance,
    },
  ],
  passages: [
    {
      id: 'p1',
      sectionId: 'section-1',
      title: 'The city garden',
      paragraphs: [{ id: 'A', text: 'The garden opened in 1990.' }],
      provenance,
    },
    {
      id: 'p2',
      sectionId: 'section-2',
      title: 'The night sky',
      paragraphs: [{ id: 'B', text: 'Stars shine brightly.' }],
      provenance,
    },
    {
      id: 'p3',
      sectionId: 'section-3',
      title: 'Ocean currents',
      paragraphs: [{ id: 'C', text: 'Warm currents flow north.' }],
      provenance,
    },
  ],
  questions: [
    {
      id: 'q1',
      paperId: 'paper',
      sectionId: 'section-1',
      skill: 'reading',
      number: 1,
      type: 'gap',
      prompt: 'The garden opened in _____.',
      answer: '1990',
      maxWords: 1,
      provenance,
    },
    {
      id: 'q2',
      paperId: 'paper',
      sectionId: 'section-1',
      skill: 'reading',
      number: 2,
      type: 'true-false',
      prompt: 'The garden opened in 2000.',
      answer: 'FALSE',
      explanation: 'The source gives 1990.',
      provenance,
    },
    {
      id: 'q3',
      paperId: 'paper',
      sectionId: 'section-2',
      skill: 'reading',
      number: 3,
      type: 'gap',
      prompt: '_____ shine brightly.',
      answer: 'Stars',
      maxWords: 1,
      provenance,
    },
    {
      id: 'q4',
      paperId: 'paper',
      sectionId: 'section-3',
      skill: 'reading',
      number: 4,
      type: 'gap',
      prompt: 'Warm currents flow _____.',
      answer: 'north',
      maxWords: 1,
      provenance,
    },
  ],
  assets: [],
};

beforeEach(() => {
  clearReadCache();
  mocks.catalog = structuredClone(baseCatalog);
  mocks.owner = 'one';
  mocks.recovery.clear();
  sessionStorage.clear();
  const state = { examAttempts: [], intensiveSessions: [], settings: { favoriteExamSectionIds: [] } };
  mocks.fb = {
    state,
    stateRef: { current: state },
    setState: vi.fn((next: MockPhase3State) => {
      mocks.fb.state = next;
    }),
    ensureAccountModule: vi.fn().mockResolvedValue(undefined),
    ensurePlanningRows: vi.fn().mockResolvedValue(undefined),
    persistNow: vi.fn(async (draft: MockPhase3State) => {
      mocks.fb.stateRef.current = draft;
      mocks.fb.state = draft;
      return true;
    }),
    toast: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function expectAllButtonsTyped(container: HTMLElement) {
  const buttons = [...container.querySelectorAll('button')];
  expect(buttons.length).toBeGreaterThan(0);
  const untyped = buttons
    .filter(btn => btn.getAttribute('type') !== 'button')
    .map(btn => btn.textContent?.trim() || btn.getAttribute('aria-label') || btn.outerHTML);
  expect(untyped, 'All non-submit buttons must declare type="button"').toEqual([]);
}

test('Ctrl/Cmd+Enter inside a textarea in ExamPracticePage does not submit or open submit confirmation', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/reading/section-1']}>
      <Routes>
        <Route path="/reading/:sectionId" element={<ExamPracticePage skill="reading" />} />
      </Routes>
    </MemoryRouter>,
  );

  const notesToggle = await screen.findByRole('button', { name: 'Evidence & paraphrase for question 1' });
  await user.click(notesToggle);
  const evidenceTextarea = await screen.findByLabelText(/Evidence for question 1/i);
  evidenceTextarea.focus();

  fireEvent.keyDown(evidenceTextarea, { key: 'Enter', ctrlKey: true });
  fireEvent.keyDown(evidenceTextarea, { key: 'Enter', metaKey: true });

  expect(screen.queryByRole('dialog', { name: 'Submit with unanswered questions?' })).not.toBeInTheDocument();
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();

  // Outside a textarea, Ctrl+Enter still triggers submit confirmation when unanswered questions remain
  const answerInput = screen.getByRole('textbox', { name: 'Answer 1' });
  answerInput.focus();
  fireEvent.keyDown(answerInput, { key: 'Enter', ctrlKey: true });
  expect(await screen.findByRole('dialog', { name: 'Submit with unanswered questions?' })).toBeInTheDocument();
});

test('all non-submit buttons have explicit type="button" in ExamPracticePage (mock & practice), ExamReviewPage, and IntensiveWorkbenchPage', async () => {
  // 1. ExamPracticePage mock start view
  const mockStartView = render(
    <MemoryRouter initialEntries={['/reading/mock/paper']}>
      <Routes>
        <Route path="/reading/mock/:paperId" element={<ExamPracticePage skill="reading" />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole('button', { name: 'Start mock' });
  expectAllButtonsTyped(mockStartView.container);
  mockStartView.unmount();

  // 2. ExamPracticePage practice view (with unanswered confirmation dialog open)
  const practiceView = render(
    <MemoryRouter initialEntries={['/reading/section-1']}>
      <Routes>
        <Route path="/reading/:sectionId" element={<ExamPracticePage skill="reading" />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole('textbox', { name: 'Answer 1' });
  expectAllButtonsTyped(practiceView.container);
  fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }));
  const confirmDialog = await screen.findByRole('dialog', { name: 'Submit with unanswered questions?' });
  expectAllButtonsTyped(confirmDialog);
  practiceView.unmount();

  // 3. ExamReviewPage (multi-section with wrong answers)
  mocks.fb.state.examAttempts = [
    {
      id: 'rev-1',
      skill: 'reading',
      mode: 'mock',
      status: 'completed',
      sourceId: 'paper',
      sectionIds: ['section-1', 'section-2'],
      responses: { q1: '1980', q2: 'FALSE', q3: 'Stars' },
      results: { q1: false, q2: true, q3: true },
      evidence: {},
      keywords: {},
      errorReasons: {},
      startedAt: '2026-10-01',
      updatedAt: '2026-10-01',
    },
  ];
  const reviewView = render(
    <MemoryRouter initialEntries={['/reading/review/rev-1']}>
      <Routes>
        <Route path="/reading/review/:attemptId" element={<ExamReviewPage skill="reading" />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole('heading', { name: 'Practice results' });
  expectAllButtonsTyped(reviewView.container);
  reviewView.unmount();

  // 4. IntensiveWorkbenchPage
  mocks.catalog = {
    schemaVersion: 1,
    papers: [{ id: 'paper', book: 8, test: 1, title: 'Cambridge 8 Test 1', provenance }],
    questions: [],
    passages: [],
    sections: [
      {
        id: 'part-1',
        paperId: 'paper',
        skill: 'listening',
        part: 1,
        title: 'Journey',
        questionTypes: [],
        questionCount: 0,
        assetId: 'audio-1',
        status: 'ready',
        provenance,
        sentences: [
          { id: 's1', text: 'The train leaves at nine.', start: 0, end: 3, alignment: 'source' },
          { id: 's2', text: 'Please bring your ticket.', start: 3, end: 6, alignment: 'source' },
        ],
      },
    ],
    assets: [
      {
        id: 'audio-1',
        paperId: 'paper',
        kind: 'audio',
        storagePath: 'audio.mp3',
        sourceUrl: 'https://example.org/audio',
        provenance,
      },
    ],
  };
  mocks.fb.state.intensiveSessions = [
    {
      ...createIntensiveSession('part-1', 's1'),
      stage: 2,
      listened: true,
      transcriptInput: 'The train leaves at nine.',
      dictationResult: 'correct',
    },
  ];
  const intensiveView = render(
    <MemoryRouter initialEntries={['/listening/intensive/part-1']}>
      <IntensiveWorkbenchPage sectionId="part-1" />
    </MemoryRouter>,
  );
  await screen.findByRole('button', { name: 'Save progress' });
  expectAllButtonsTyped(intensiveView.container);
});
