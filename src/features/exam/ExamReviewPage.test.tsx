import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { ExamAsset, ExamAttempt, ExamPaper, ExamPassage, ExamQuestion, ExamSection } from '../../domain/exam/types';
import type { StudySettings } from '../../domain/state';
import { ExamReviewPage } from './ExamReviewPage';

type MockExamReviewState = {
  settings: Partial<StudySettings>;
  plans: unknown[];
  examAttempts: Array<Partial<ExamAttempt>>;
  vocabulary: unknown[];
};

type MockExamReviewFieldbook = {
  state: MockExamReviewState;
  stateRef: { current: MockExamReviewState };
  setState: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
  ensureAccountModule: ReturnType<typeof vi.fn>;
};

const mocks = vi.hoisted(() => ({
  fb: null as unknown as MockExamReviewFieldbook,
  recovery: new Map<string, unknown>(),
  catalog: { papers: [] as ExamPaper[], sections: [] as Array<Partial<ExamSection>>, passages: [] as ExamPassage[], questions: [] as ExamQuestion[], assets: [] as ExamAsset[] },
}));

vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../storage/remote', () => ({ accountId: () => 'owner-1' }));
vi.mock('../../storage/examRecovery', () => ({
  readExamRecovery: (owner: string, key: string) => mocks.recovery.get(`${owner}:${key}`),
  readExamRecoveries: (owner: string, scope: string) =>
    [...mocks.recovery]
      .filter(([key]) => key === `${owner}:${scope}` || key.startsWith(`${owner}:${scope}:`))
      .map(([, data]) => structuredClone(data)),
  writeExamRecovery: (owner: string, key: string, value: unknown) => mocks.recovery.set(`${owner}:${key}`, structuredClone(value)),
  clearExamRecovery: (owner: string, key: string) => mocks.recovery.delete(`${owner}:${key}`),
}));
vi.mock('./useExamCatalog', async importOriginal => ({
  ...await importOriginal<typeof import('./useExamCatalog')>(),
  useExamCatalog: () => ({ catalog: mocks.catalog, loading: false, error: '', reload: vi.fn() }),
}));

function makeAttempt(skill: 'reading' | 'listening', overrides: Partial<ExamAttempt> = {}): Partial<ExamAttempt> {
  return {
    id: `${skill}-1`,
    skill,
    mode: 'mock',
    status: 'completed',
    sourceId: 'paper-1',
    sectionIds: ['sec-1'],
    score: 30,
    total: 40,
    responses: { q1: 'wrong' },
    results: { q1: false },
    evidence: {},
    keywords: {},
    errorReasons: {},
    startedAt: '2026-10-14T10:00:00Z',
    completedAt: '2026-10-14T11:00:00Z',
    updatedAt: '2026-10-14T11:00:00Z',
    questionSnapshot: [
      { id: 'q1', number: 1, type: 'gap', prompt: '1. Sample question', answer: 'right', sectionId: 'sec-1', paperId: 'paper-1', skill } as unknown as ExamQuestion,
    ],
    ...overrides,
  };
}

beforeEach(() => {
  mocks.recovery.clear();
  mocks.catalog = { papers: [], sections: [], passages: [], questions: [], assets: [] };
  const state: MockExamReviewState = {
    settings: { examTrack: 'academic' },
    plans: [],
    examAttempts: [],
    vocabulary: [],
  };
  mocks.fb = {
    state,
    stateRef: { current: state },
    setState: vi.fn((next: MockExamReviewState) => { mocks.fb.state = next; mocks.fb.stateRef.current = next; }),
    persistNow: vi.fn(async () => true),
    ensureAccountModule: vi.fn(async () => state),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderReview(skill: 'reading' | 'listening', attemptId: string) {
  return render(
    <MemoryRouter initialEntries={[`/${skill}/review/${attemptId}`]}>
      <Routes>
        <Route path="/:skill/review/:attemptId" element={<ExamReviewPage skill={skill} />} />
      </Routes>
    </MemoryRouter>,
  );
}

test('displays official Band badge using active examTrack and marks partial sets as estimated', () => {
  mocks.fb.state.examAttempts = [
    makeAttempt('reading', { id: 'r-full', score: 30, total: 40 }),
    makeAttempt('reading', { id: 'r-part', score: 10, total: 13 }),
  ];

  // Academic: 30/40 -> Band 7.0
  const academicView = renderReview('reading', 'r-full');
  expect(screen.getByText(/Band 7\.0/)).toBeInTheDocument();
  expect(screen.queryByText(/estimated/i)).not.toBeInTheDocument();
  academicView.unmount();

  // General Training: 30/40 -> Band 6.0
  mocks.fb.state.settings.examTrack = 'general-training';
  const gtView = renderReview('reading', 'r-full');
  expect(screen.getByText(/Band 6\.0/)).toBeInTheDocument();
  gtView.unmount();

  // Partial section: 10/13 -> estimated
  renderReview('reading', 'r-part');
  expect(screen.getByText(/Band.*estimated/i)).toBeInTheDocument();
});

test('uses split Listening vs Reading error taxonomy and preserves legacy saved reasons', async () => {
  mocks.fb.state.examAttempts = [
    makeAttempt('reading', { id: 'r-tax', score: 0, total: 1 }),
    makeAttempt('listening', { id: 'l-tax', score: 0, total: 1, errorReasons: { q1: 'Legacy custom reason' } }),
  ];
  const user = userEvent.setup();

  // Reading taxonomy keeps 'Not Given confused with False'
  const rView = renderReview('reading', 'r-tax');
  await user.click(screen.getByText('Add review notes'));
  await user.click(screen.getByRole('combobox', { name: /Error reason/i }));
  expect(screen.getByRole('option', { name: 'Not Given confused with False' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'Connected speech / linking' })).not.toBeInTheDocument();
  rView.unmount();

  // Listening taxonomy uses listening-specific reasons and keeps legacy reason selectable
  renderReview('listening', 'l-tax');
  const reasonCombo = screen.getByRole('combobox', { name: /Error reason/i });
  expect(reasonCombo).toHaveTextContent('Legacy custom reason');
  await user.click(reasonCombo);
  const listbox = screen.getByRole('listbox');
  expect(within(listbox).getByRole('option', { name: 'Connected speech / linking' })).toBeInTheDocument();
  expect(within(listbox).getByRole('option', { name: 'Accent / pronunciation' })).toBeInTheDocument();
  expect(within(listbox).getByRole('option', { name: 'Singular / plural' })).toBeInTheDocument();
  expect(within(listbox).getByRole('option', { name: 'Number / spelling' })).toBeInTheDocument();
  expect(within(listbox).getByRole('option', { name: 'Self-correction distractor' })).toBeInTheDocument();
  expect(within(listbox).getByRole('option', { name: 'Legacy custom reason' })).toBeInTheDocument();
  expect(within(listbox).queryByRole('option', { name: 'Not Given confused with False' })).not.toBeInTheDocument();
});

test('unsaved annotation edits activate beforeunload, sticky save bar, and styled leave dialog without window.confirm', async () => {
  mocks.fb.state.examAttempts = [makeAttempt('listening', { id: 'l-guard', score: 0, total: 1 })];
  const view = render(
    <MemoryRouter initialEntries={['/listening/review/l-guard']}>
      <Routes>
        <Route path="/:skill/review/:attemptId" element={<ExamReviewPage skill="listening" />} />
        <Route path="/:skill/review" element={<div>Review queue destination</div>} />
      </Routes>
    </MemoryRouter>,
  );

  // Clean state does not block beforeunload and save bar is not sticky
  const actionsBar = view.container.querySelector('.exam-review-actions');
  expect(actionsBar).not.toHaveClass('is-sticky');
  const cleanUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(cleanUnload);
  expect(cleanUnload.defaultPrevented).toBe(false);

  // Editing notes makes annotations dirty, activates sticky bar, and activates styled leave guard
  await userEvent.click(screen.getByText('Add review notes'));
  fireEvent.change(screen.getByLabelText(/Evidence for/i), { target: { value: 'Transcript line 2' } });
  expect(actionsBar).toHaveClass('is-sticky');

  const dirtyUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(dirtyUnload);
  expect(dirtyUnload.defaultPrevented).toBe(true);

  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(confirmSpy).not.toHaveBeenCalled();
  const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
  expect(dialog).toBeVisible();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  // Clicking an internal link opens the styled leave dialog and confirms departure
  await userEvent.click(screen.getByRole('link', { name: 'Review queue' }));
  expect(confirmSpy).not.toHaveBeenCalled();
  const linkDialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
  await userEvent.click(within(linkDialog).getByRole('button', { name: 'Leave review' }));
  expect(await screen.findByText('Review queue destination')).toBeInTheDocument();
});

test('defers mounting PartVocabularyPanel until Vocabulary from this part disclosure opens', async () => {
  mocks.catalog = {
    papers: [],
    sections: [{ id: 'sec-1', paperId: 'paper-1', skill: 'reading', part: 1, title: 'Passage 1', sentences: [] }],
    passages: [],
    questions: [],
    assets: [],
  };
  mocks.fb.state.examAttempts = [makeAttempt('reading', { id: 'r-vocab' })];

  const user = userEvent.setup();
  renderReview('reading', 'r-vocab');

  const summary = screen.getByText('Vocabulary from this part');
  expect(mocks.fb.ensureAccountModule).not.toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: 'Part vocabulary' })).not.toBeInTheDocument();

  await user.click(summary);
  expect(mocks.fb.ensureAccountModule).toHaveBeenCalledWith('vocabulary');
  expect(await screen.findByRole('heading', { name: 'Part vocabulary' })).toBeInTheDocument();
});

test('a saved error reason can lead to a related exercise and back to the original question', async () => {
  mocks.fb.state.examAttempts = [
    makeAttempt('reading', { errorReasons: { q1: 'Missed paraphrase' } }),
    makeAttempt('listening', { errorReasons: { q1: 'Connected speech / linking' } }),
  ];
  for (const [skill, expected] of [['reading', 'r-locate'], ['listening', 'l-sound']] as const) {
    const view = renderReview(skill, skill + '-1');
    const link = screen.getByRole('link', { name: 'Practise a related skill' });
    const url = new URL(link.getAttribute('href')!, 'https://fieldbook.local');
    expect(url.pathname).toBe('/' + skill + '/learn');
    expect(url.searchParams.get('lesson')).toBe(expected);
    expect(url.searchParams.get('returnTo')).toBe('/' + skill + '/review/' + skill + '-1#exam-review-q1');
    fireEvent.change(screen.getByRole('textbox', { name: /^Evidence for question 1/i }), { target: { value: 'Draft evidence' } });
    expect(screen.queryByRole('link', { name: 'Practise a related skill' })).toBeNull();
    view.unmount();
  }
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});
