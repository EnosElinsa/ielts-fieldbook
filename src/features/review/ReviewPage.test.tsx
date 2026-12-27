import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { StudyPlan } from '../../domain/plans';
import type { AssessmentRecord, Attempt, ErrorItem, SpeakingTopic, WritingQuestion } from '../../domain/state';
import { ReviewPage } from './ReviewPage';
import { completeReview, reviewError } from '../../domain';

type MockReviewState = {
  sessions: Array<Partial<Attempt>>;
  assessments: Array<Partial<AssessmentRecord>>;
  errors: Array<Partial<ErrorItem>>;
  questions: Array<Partial<WritingQuestion>>;
  speakingTopics: Array<Partial<SpeakingTopic>>;
  plans?: Array<Partial<StudyPlan>>;
  activePlanId?: string | null;
};

type MockReviewFieldbook = {
  activeSkill: string;
  state: MockReviewState;
  stateRef?: { current: MockReviewState };
  openFeedbackImport: ReturnType<typeof vi.fn>;
  startTargetedPractice: ReturnType<typeof vi.fn>;
  downloadFile: ReturnType<typeof vi.fn>;
  buildAssessmentRequest: ReturnType<typeof vi.fn>;
  buildSpeakingAssessmentRequest?: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  setState: ReturnType<typeof vi.fn>;
  reviewError?: ReturnType<typeof vi.fn> | ((draft: MockReviewState, id: string, reviewedAt?: string, options?: { matched?: boolean }) => void);
  resolveError?: ReturnType<typeof vi.fn> | ((draft: MockReviewState, id: string, resolved: boolean) => void);
  completeReview?: ReturnType<typeof vi.fn>;
  refreshPlanningState?: ReturnType<typeof vi.fn>;
  persistNow?: ReturnType<typeof vi.fn>;
};

const { mockFieldbook } = vi.hoisted(() => ({ mockFieldbook: { current: null as unknown as MockReviewFieldbook } }));
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mockFieldbook.current }));

beforeEach(() => {
  sessionStorage.clear();
  mockFieldbook.current = {
    activeSkill: 'writing',
    state: {
      sessions: [
        { id: 'pending', name: 'Cities essay', skill: 'writing', questionId: 'q1', date: '2026-10-09T12:00:00Z', essay: 'My essay', words: 250 },
        { id: 'assessed', name: 'Education essay', skill: 'writing', questionId: 'q2', date: '2026-10-08T12:00:00Z', essay: 'My second essay', words: 260, assessmentId: 'a1' },
      ],
      assessments: [{ id: 'a1', sessionId: 'assessed', skill: 'writing', date: '2026-10-09T12:00:00Z', overall: '6.5' }],
      errors: [{ id: 'e1', code: 'CC-ORG', text: 'Improve the link between paragraphs', sourceSessionId: 'assessed', date: '2026-10-09T12:00:00Z' }],
      questions: [{ id: 'q1', type: '2', prompt: 'Describe a city.' }],
      speakingTopics: [],
    },
    openFeedbackImport: vi.fn(), startTargetedPractice: vi.fn(), downloadFile: vi.fn(),
    buildAssessmentRequest: vi.fn(() => 'Assessment request'), toast: vi.fn(),
    setState: vi.fn((next: MockReviewState) => { mockFieldbook.current.state = next; }),
  };
});

test('review returns with its saved search and status filter', async () => {
  const first = mount();
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox', {name:'Search attempts'}), 'Cities');
  await user.click(screen.getByRole('combobox', {name:'Attempt status'}));
  await user.click(screen.getByRole('option', {name:'Awaiting feedback'}));
  first.unmount();
  mount();
  expect(screen.getByRole('textbox', {name:'Search attempts'})).toHaveValue('Cities');
  expect(screen.getByRole('combobox', {name:'Attempt status'})).toHaveTextContent('Awaiting feedback');
  expect(screen.queryByText('Education essay')).not.toBeInTheDocument();
});
afterEach(cleanup);
const mount = (route = '/review') => render(<MemoryRouter initialEntries={[route]}><Routes><Route path="/review" element={<ReviewPage />} /><Route path="/reading/review" element={<p>Reading review queue</p>} /><Route path="/listening/review" element={<p>Listening review queue</p>} /></Routes></MemoryRouter>);

test('route skill selects speaking attempts when the saved skill is writing', async () => {
  mockFieldbook.current.state.sessions.push({ id: 'speaking', name: 'Part two answer', skill: 'speaking', questionId: 'topic', date: '2026-10-10T12:00:00Z', essay: 'Answer', words: 85 });
  mockFieldbook.current.state.speakingTopics.push({ id: 'topic', title: 'A trip' });
  mount('/review?skill=speaking');
  expect(screen.getByText('Part two answer')).toBeInTheDocument();
  expect(screen.queryByText('Cities essay')).not.toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole('button', { name: 'More actions for Part two answer' }));
  expect(await screen.findByRole('menuitem', { name: 'Transcript' })).toBeInTheDocument();
});

test('each attempt has one primary action and a band chip that opens its score report', async () => {
  const view = mount();
  const rows = [...view.container.querySelectorAll('.review-attempts > li')] as HTMLElement[];
  expect(rows).toHaveLength(2);
  rows.forEach(row => expect(row.querySelectorAll('.btn.primary')).toHaveLength(1));
  expect(within(rows[0]).getByRole('button', { name: 'Copy feedback request' })).toBeInTheDocument();
  expect(within(rows[0]).getByText('Awaiting feedback')).toBeInTheDocument();
  expect(within(rows[1]).getByRole('link', { name: /^Band 6\.5/ })).toHaveAttribute('href', '/review/a1');
  expect(within(rows[1]).getByRole('link', { name: 'Open feedback' })).toHaveAttribute('href', '/review/a1');
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'More actions for Cities essay' }));
  expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(['Essay', 'Continue', 'Download request', 'Add feedback']);
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'More actions for Education essay' }));
  expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(['Essay', 'Continue']);
});

test('copying a feedback request is the primary action for an unmarked attempt', async () => {
  mount();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Copy feedback request' }));
  expect(mockFieldbook.current.buildAssessmentRequest).toHaveBeenCalledWith(mockFieldbook.current.state.sessions[0], mockFieldbook.current.state.questions[0]);
});

test('mistakes show the revision once with one shared subtitle', () => {
  mockFieldbook.current.state.errors = [{ id: 'e2', code: 'LR-COLLOC', text: 'makes transport popular → encourages more people to use transport: natural collocation', next: 'encourages more people to use transport', sourceSessionId: 'assessed', date: '2026-10-09T12:00:00Z' }];
  mount();
  expect(screen.getByText('Corrections from your feedback. Practise each one until it sticks.')).toBeInTheDocument();
  expect(screen.queryByText(/^Next:/)).not.toBeInTheDocument();
  cleanup();
  mount('/review?skill=speaking');
  expect(screen.getByText('Corrections from your feedback. Practise each one until it sticks.')).toBeInTheDocument();
});

test('filtering awaiting feedback hides assessed attempts while keeping feedback actions available', async () => {
  mount();
  const user = userEvent.setup();
  await user.click(screen.getByRole('combobox', { name: 'Attempt status' }));
  await user.click(screen.getByRole('option', { name: 'Awaiting feedback' }));
  expect(screen.getByText('Cities essay')).toBeInTheDocument();
  expect(screen.queryByText('Education essay')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'More actions for Cities essay' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Add feedback' }));
  expect(mockFieldbook.current.openFeedbackImport).toHaveBeenCalledOnce();
});

test('exports an assessment request using the source attempt and matching question', async () => {
  mount();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'More actions for Cities essay' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Download request' }));
  expect(mockFieldbook.current.buildAssessmentRequest).toHaveBeenCalledWith(mockFieldbook.current.state.sessions[0], mockFieldbook.current.state.questions[0]);
  expect(mockFieldbook.current.downloadFile).toHaveBeenCalledWith('ielts-assessment-request-pending.md', 'Assessment request', 'text/markdown');
});

test('targeted practice links the source attempt and specific mistake', async () => {
  mount();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Practise this' }));
  expect(mockFieldbook.current.startTargetedPractice).toHaveBeenCalledWith(mockFieldbook.current.state.sessions[1], 'e1');
});

test('review once opens the specific report that created the mistake, even after a second import', async () => {
  const fb = mockFieldbook.current;
  fb.stateRef = { current: fb.state };
  fb.state.assessments.push({ id: 'earlier', sessionId: 'assessed', skill: 'writing', date: '2026-10-08T14:00:00Z',
    editRows: [{ original: 'My second essay', revised: 'The next draft', reason: 'Connect the ideas.', tag: 'CC-ORG' }] });
  fb.state.errors = [{ id: 'earlier-error-0', text: 'My second essay → The next draft', next: 'The next draft', code: 'CC-ORG', sourceSessionId: 'assessed', sourceAssessmentId: 'earlier' }];
  fb.reviewError = vi.fn();
  fb.persistNow = vi.fn().mockResolvedValue(true);
  render(<MemoryRouter initialEntries={['/review']}><Routes>
    <Route path="/review" element={<ReviewPage />} />
    <Route path="/review/earlier" element={<p>Earlier report</p>} />
    <Route path="/review/a1" element={<p>Newer report</p>} />
  </Routes></MemoryRouter>);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'More actions for CC-ORG' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Review once' }));
  expect(await screen.findByText('Earlier report')).toBeInTheDocument();
});

test('a missing quotation cannot seed a rewrite and a stale pointer cannot attach to another essay', () => {
  const state = mockFieldbook.current.state;
  state.sessions[0].assessmentId = 'a1';
  state.assessments[0].editRows = [{ original: 'Not in the source.', revised: 'An alternative.', reason: 'Inaccurate.', tag: 'TA' }];
  state.errors = [{ id: 'a1-error-0', text: 'Not in the source. → An alternative.', next: 'An alternative.', code: 'TA', sourceSessionId: 'assessed', sourceAssessmentId: 'a1' }];
  mount();
  expect(screen.queryByRole('button', { name: 'Practise this' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Copy feedback request' })).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: 'Open feedback' })).toHaveLength(1);
});

test('reviewing and resolving mistakes save only errors, preserving unrelated drafts', async () => {
  const fb = mockFieldbook.current;
  fb.stateRef = { current: fb.state };
  fb.reviewError = vi.fn(); fb.resolveError = vi.fn();
  fb.persistNow = vi.fn().mockResolvedValue(false);
  mount();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'More actions for CC-ORG' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Review once' }));
  await waitFor(() => expect(fb.persistNow).toHaveBeenCalledTimes(1));
  expect(fb.persistNow).toHaveBeenLastCalledWith(expect.any(Object), { collections: ['errors'], onError: expect.any(Function) });
  expect(fb.toast).not.toHaveBeenCalledWith('Review saved.');
  await user.click(screen.getByRole('button', { name: 'More actions for CC-ORG' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Mark corrected myself' }));
  await waitFor(() => expect(fb.persistNow).toHaveBeenCalledTimes(2));
  expect(fb.persistNow).toHaveBeenLastCalledWith(expect.any(Object), { collections: ['errors'], onError: expect.any(Function) });
});

test('a search with no matches can clear filters without pretending the account is empty', async () => {
  mount();
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox', { name: 'Search attempts' }), 'no match');
  expect(screen.getByText('No attempts match your filters.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByText('Cities essay')).toBeInTheDocument();
});

test('reading skill dispatches to the receptive review queue and excludes writing feedback', () => {
  mount('/review?skill=reading');
  expect(screen.getByText('Reading review queue')).toBeInTheDocument();
  expect(screen.queryByText('Cities essay')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Import feedback' })).not.toBeInTheDocument();
});

test('listening skill dispatches to the receptive review queue', () => {
  mount('/review?skill=listening');
  expect(screen.getByText('Listening review queue')).toBeInTheDocument();
});

test('attempts and feedback use newest dates first regardless of database row order', () => {
  const state = mockFieldbook.current.state;
  state.assessments.push(
    { id: 'old', sessionId: null, skill: 'writing', task: 'Task 1', date: '2026-10-01T12:00:00Z', overall: '6' },
    { id: 'new', sessionId: 'deleted', skill: 'writing', task: 'Task 2', date: '2026-10-05T12:00:00Z', overall: '7' },
  );
  const view = mount();
  expect([...view.container.querySelectorAll('.review-attempts h3')].map(node => node.textContent)).toEqual(['Cities essay', 'Education essay']);
  expect(screen.getByRole('heading', { name: 'Feedback without a saved attempt' })).toBeInTheDocument();
  expect([...view.container.querySelectorAll('.review-unlinked h3')].map(node => node.textContent)).toEqual(['Task 2', 'Task 1']);
  expect(within(view.container.querySelector('.review-unlinked')!).getByRole('link', { name: /^Band 7\.0/ })).toHaveAttribute('href', '/review/new');
});

test('pasted search text ignores surrounding whitespace', async () => {
  mount();
  await userEvent.setup().type(screen.getByRole('textbox', { name: 'Search attempts' }), '  Cities  ');
  expect(screen.getByText('Cities essay')).toBeInTheDocument();
  expect(screen.queryByText('Education essay')).not.toBeInTheDocument();
});

test('markReviewDone alerts on unreviewed mistakes and completes bound error-review once satisfied', async () => {
  const fb = mockFieldbook.current;
  fb.stateRef = { current: fb.state };
  fb.completeReview = vi.fn(completeReview);
  fb.refreshPlanningState = vi.fn();
  fb.setState = vi.fn((next: MockReviewState) => { fb.state = next; });
  fb.state.plans = [{
    id: 'rev-plan',
    kind: 'review',
    skill: 'writing',
    status: 'in_progress',
    startedAt: '2026-10-10T10:00:00Z',
    target: { type: 'error-review', errorIds: ['e1'] },
  }];
  fb.state.activePlanId = 'rev-plan';
  fb.persistNow = vi.fn(async (draft: MockReviewState) => { fb.stateRef!.current = draft; fb.state = draft; return true; });

  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole('button', { name: 'Mark review done' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Review or mark corrected 1 targeted mistake');
  expect(fb.persistNow).not.toHaveBeenCalled();

  fb.state.errors[0].resolved = true;
  await user.click(screen.getByRole('button', { name: 'Mark review done' }));
  await waitFor(() => expect(fb.persistNow).toHaveBeenCalledTimes(1));
  expect(fb.completeReview).toHaveBeenCalledWith(expect.any(Object), { planId: 'rev-plan' });
  expect(fb.persistNow).toHaveBeenCalledWith(
    expect.objectContaining({ activePlanId: null }),
    { collections: ['errors', 'plans', 'profile'], onError: expect.any(Function) },
  );
  expect(fb.toast).toHaveBeenCalledWith('Review done.');
});

test('toggleResolved rolls back error and plan completion on failure and retries once on planning conflict', async () => {
  const fb = mockFieldbook.current;
  fb.stateRef = { current: fb.state };
  fb.resolveError = (draft: MockReviewState, id: string, resolved: boolean) => {
    const item = draft.errors.find((row) => row.id === id);
    if (item) item.resolved = resolved;
  };
  fb.completeReview = vi.fn(completeReview);
  fb.refreshPlanningState = vi.fn().mockResolvedValue(undefined);
  fb.setState = vi.fn((next: MockReviewState) => { fb.state = next; });
  fb.state.plans = [{
    id: 'rev-plan',
    kind: 'review',
    skill: 'writing',
    status: 'in_progress',
    startedAt: '2026-10-10T10:00:00Z',
    target: { type: 'error-review', errorIds: ['e1'] },
  }];
  fb.state.activePlanId = 'rev-plan';
  fb.persistNow = vi.fn()
    .mockImplementationOnce(async (draft: MockReviewState, options?: { onError?: (msg: string) => void }) => {
      fb.stateRef!.current = draft; fb.state = draft;
      options?.onError?.('Network offline.');
      return false;
    })
    .mockImplementationOnce(async (draft: MockReviewState, options?: { onError?: (msg: string) => void }) => {
      fb.stateRef!.current = draft; fb.state = draft;
      options?.onError?.('Schedule changed on another device.');
      return false;
    })
    .mockImplementationOnce(async (draft: MockReviewState) => {
      fb.stateRef!.current = draft; fb.state = draft;
      return true;
    });

  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole('button', { name: 'More actions for CC-ORG' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Mark corrected myself' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Network offline.');
  expect(fb.stateRef!.current.errors[0].resolved).toBeFalsy();
  expect(fb.stateRef!.current.plans![0].status).toBe('in_progress');
  expect(fb.stateRef!.current.activePlanId).toBe('rev-plan');

  await user.click(screen.getByRole('button', { name: 'More actions for CC-ORG' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Mark corrected myself' }));
  await waitFor(() => expect(fb.refreshPlanningState).toHaveBeenCalledTimes(1));
  expect(fb.persistNow).toHaveBeenCalledTimes(3);
  expect(fb.stateRef!.current.plans![0].status).toBe('completed');
  expect(fb.toast).toHaveBeenCalledWith('Review task complete.');
});

test('hides Mark review done when no reviewTask is active', () => {
  mockFieldbook.current.state.plans = [];
  mockFieldbook.current.state.activePlanId = null;
  mount();
  expect(screen.queryByRole('button', { name: 'Mark review done' })).not.toBeInTheDocument();
});

test('paginates sessions and errors at 20 items per page with Previous and Next controls', async () => {
  mockFieldbook.current.state.sessions = Array.from({ length: 25 }, (_, i) => ({
    id: `s-${i}`,
    name: `Essay ${String(i + 1).padStart(2, '0')}`,
    skill: 'writing',
    questionId: 'q1',
    date: `2026-10-${String(25 - Math.floor(i / 2)).padStart(2, '0')}T${String(23 - (i % 24)).padStart(2, '0')}:00:00Z`,
    essay: 'Sample text',
    words: 200,
  }));
  mockFieldbook.current.state.errors = Array.from({ length: 23 }, (_, i) => ({
    id: `err-${i}`,
    code: `LR-${i + 1}`,
    text: `Correction ${i + 1}`,
    sourceSessionId: 's-0',
    date: '2026-10-09T12:00:00Z',
  }));

  const view = mount();
  const user = userEvent.setup();
  expect(view.container.querySelectorAll('.review-attempts > li')).toHaveLength(20);
  expect(screen.getAllByText(/Page 1 of 2/)).toHaveLength(2);
  const attemptsNav = screen.getByRole('navigation', { name: 'Attempts pages' });
  const mistakesNav = screen.getByRole('navigation', { name: 'Mistakes pages' });
  expect(within(mistakesNav).getByRole('button', { name: 'Previous page' })).toBeDisabled();
  expect(within(mistakesNav).getByRole('button', { name: 'Next page' })).toBeEnabled();
  expect(within(mistakesNav).getByText('Page 1 of 2')).toBeInTheDocument();
  await user.click(within(attemptsNav).getByRole('button', { name: 'Next page' }));
  expect(view.container.querySelectorAll('.review-attempts > li')).toHaveLength(5);
  await user.click(within(mistakesNav).getByRole('button', { name: 'Next page' }));
  expect(view.container.querySelectorAll('.review-mistakes > li')).toHaveLength(3);
});

test('review.css styles .review-recall-drawer and its controls without !important', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const css = readFileSync(resolve(process.cwd(), 'src/styles/review.css'), 'utf8');
  expect(css).toMatch(/\.review-recall-drawer\s*\{/);
  expect(css).toMatch(/\.review-recall-drawer\s+input\s*\{[^}]*min-height:\s*44px/);
  expect(css).not.toMatch(/!important/);
});

test('active-recall rewrite check compares typed correction against saved fix and schedules review interval', async () => {
  const fb = mockFieldbook.current;
  fb.stateRef = { current: fb.state };
  fb.reviewError = vi.fn((draft: MockReviewState, id: string) => {
    const row = draft.errors.find((e) => e.id === id);
    if (row) { row.reviewCount = (row.reviewCount || 0) + 1; row.nextReviewAt = '2026-10-12T00:00:00Z'; }
  });
  fb.persistNow = vi.fn(async (draft: MockReviewState) => { fb.stateRef!.current = draft; fb.state = draft; return true; });
  fb.state.errors = [{
    id: 'e1',
    code: 'LR-COL',
    text: 'do a mistake → make a mistake: natural collocation',
    next: 'make a mistake',
    sourceSessionId: 'assessed',
    date: '2026-10-09T12:00:00Z',
  }];

  mount();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /Rewrite from memory/i }));
  const recallInput = screen.getByRole('textbox', { name: /Rewrite from memory/i });
  await user.type(recallInput, 'make a mistake');
  await user.click(screen.getByRole('button', { name: /Check|Confirm/i }));
  await waitFor(() => expect(fb.persistNow).toHaveBeenCalled());
  expect(fb.persistNow).toHaveBeenLastCalledWith(expect.any(Object), expect.objectContaining({ collections: ['errors'] }));
  expect(fb.toast).toHaveBeenCalledWith('Exact recall confirmed. Next review scheduled.');
});

test('active-recall drawer masks corrected half before submission, submits via form Enter (ignoring IME), and resets interval on mismatch', async () => {
  const fb = mockFieldbook.current;
  fb.stateRef = { current: fb.state };
  fb.reviewError = vi.fn((draft: MockReviewState, id: string, reviewedAt?: string, options?: { matched?: boolean }) =>
    reviewError(draft as Parameters<typeof reviewError>[0], id, reviewedAt || '2026-10-10T12:00:00Z', options));
  fb.completeReview = vi.fn(completeReview);
  fb.persistNow = vi.fn(async (draft: MockReviewState) => { fb.stateRef!.current = draft; fb.state = draft; return true; });
  fb.state.errors = [
    {
      id: 'e1',
      code: 'LR-COL',
      text: 'do a mistake → make a mistake: natural collocation',
      next: 'make a mistake',
      reviewCount: 3,
      sourceSessionId: 'assessed',
      date: '2026-10-09T12:00:00Z',
    },
    {
      id: 'e2',
      code: 'GRA-TNS',
      text: 'Recall the passive form',
      sourceSessionId: 'assessed',
      date: '2026-10-09T12:00:00Z',
    },
  ];
  fb.state.plans = [{
    id: 'rev-plan',
    kind: 'review',
    skill: 'writing',
    status: 'in_progress',
    startedAt: '2026-10-09T00:00:00Z',
    target: { type: 'error-review', errorIds: ['e1'] },
  }];
  fb.state.activePlanId = 'rev-plan';

  const view = mount();
  const user = userEvent.setup();
  const e1Row = screen.getByText('LR-COL').closest('li')!;
  const e2Row = screen.getByText('GRA-TNS').closest('li')!;

  await user.click(within(e2Row).getByRole('button', { name: /Rewrite from memory/i }));
  expect(within(e2Row).getByText(/•••• \(recall from memory\)/)).toBeInTheDocument();
  expect(within(e2Row).queryByText(/Recall the passive form/)).not.toBeInTheDocument();

  await user.click(within(e1Row).getByRole('button', { name: /Rewrite from memory/i }));
  expect(within(e1Row).getByText(/do a mistake → ••••: natural collocation/)).toBeInTheDocument();
  expect(within(e1Row).queryByText(/make a mistake/)).not.toBeInTheDocument();

  const recallForm = e1Row.querySelector('form.review-recall-drawer');
  expect(recallForm).not.toBeNull();
  const recallInput = within(e1Row).getByRole('textbox', { name: /Rewrite from memory/i });
  await user.type(recallInput, 'do a wrong guess');

  fireEvent.keyDown(recallInput, { key: 'Enter', isComposing: true });
  expect(fb.persistNow).not.toHaveBeenCalled();

  await user.keyboard('{Enter}');
  await waitFor(() => expect(fb.persistNow).toHaveBeenCalledTimes(1));
  expect(fb.reviewError).toHaveBeenCalledWith(expect.any(Object), 'e1', undefined, { matched: false });
  expect(fb.stateRef!.current.errors.find((e) => e.id === 'e1')?.reviewCount).toBe(0);
  expect(Date.parse(fb.stateRef!.current.errors.find((e) => e.id === 'e1')!.nextReviewAt!)).toBe(Date.parse('2026-10-11T12:00:00.000Z'));
  expect(within(e1Row).getByText(/do a mistake → make a mistake: natural collocation/)).toBeInTheDocument();
  expect(within(e1Row).getByRole('status')).toHaveTextContent('Compare with saved fix: make a mistake');
  expect(fb.toast).toHaveBeenCalledWith('Review task complete.');

  view.unmount();
});

test('failed active-recall outside a review task shows the tomorrow retry toast', async () => {
  const fb = mockFieldbook.current;
  fb.stateRef = { current: fb.state };
  fb.reviewError = vi.fn((draft: MockReviewState, id: string, reviewedAt?: string, options?: { matched?: boolean }) =>
    reviewError(draft as Parameters<typeof reviewError>[0], id, reviewedAt || '2026-10-10T12:00:00Z', options));
  fb.persistNow = vi.fn(async (draft: MockReviewState) => { fb.stateRef!.current = draft; fb.state = draft; return true; });
  fb.state.errors = [{
    id: 'e1',
    code: 'LR-COL',
    text: 'do a mistake -> make a mistake',
    next: 'make a mistake',
    sourceSessionId: 'assessed',
    date: '2026-10-09T12:00:00Z',
  }];

  mount();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: /Rewrite from memory/i }));
  expect(screen.getByText(/do a mistake → ••••/)).toBeInTheDocument();
  const recallInput = screen.getByRole('textbox', { name: /Rewrite from memory/i });
  await user.type(recallInput, 'wrong answer');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(fb.persistNow).toHaveBeenCalledTimes(1));
  expect(fb.toast).toHaveBeenCalledWith('Not an exact match yet. Compare the saved fix and review again tomorrow.');
});

test('speaking feedback export threads audioAssessed flag to buildSpeakingAssessmentRequest', async () => {
  mockFieldbook.current.buildSpeakingAssessmentRequest = vi.fn(() => 'Speaking 3 request');
  mockFieldbook.current.state.sessions.push({
    id: 'sp-audio',
    name: 'Part 2 recording',
    skill: 'speaking',
    part: '2',
    questionId: 'topic-1',
    date: '2026-10-10T12:00:00Z',
    essay: 'Spoken transcript',
    words: 80,
    audioId: 'audio-1',
    audioAssessed: true,
  });
  mockFieldbook.current.state.speakingTopics.push({ id: 'topic-1', part: 2, title: 'Topic 1' });

  mount('/review?skill=speaking');
  await userEvent.setup().click(screen.getByRole('button', { name: 'Copy feedback request' }));
  expect(mockFieldbook.current.buildSpeakingAssessmentRequest).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'sp-audio', audioAssessed: true }),
    expect.objectContaining({ id: 'topic-1' }),
    { audioAssessed: true },
  );
});

test('ReviewPage restores URL filter/pagination on mount, persists changes to URL & sessionStorage, and renders completedPlan banner', async () => {
  mockFieldbook.current.state.sessions = Array.from({ length: 25 }, (_, i) => ({
    id: `s-${i}`,
    name: `Essay ${String(i + 1).padStart(2, '0')}`,
    skill: 'writing',
    questionId: 'q1',
    date: `2026-10-${String(25 - Math.floor(i / 2)).padStart(2, '0')}T${String(23 - (i % 24)).padStart(2, '0')}:00:00Z`,
    essay: 'Sample text',
    words: 200,
    ...(i === 0 ? { assessmentId: 'a1' } : {}),
  }));
  mockFieldbook.current.state.errors = Array.from({ length: 23 }, (_, i) => ({
    id: `err-${i}`,
    code: `LR-${i + 1}`,
    text: `Correction ${i + 1}`,
    sourceSessionId: 's-0',
    date: '2026-10-09T12:00:00Z',
  }));
  mockFieldbook.current.state.plans = [
    { id: 'plan-done', title: 'Writing task completed', status: 'completed', skill: 'writing' },
  ];

  function LocationOut() {
    const loc = useLocation();
    return <output aria-label="Review address">{loc.pathname + loc.search}</output>;
  }

  const user = userEvent.setup();
  const view = render(
    <MemoryRouter initialEntries={['/review?skill=writing&attemptsPage=2&errorsPage=2&completedPlan=plan-done']}>
      <Routes>
        <Route path="/review" element={<><ReviewPage /><LocationOut /></>} />
        <Route path="/today" element={<p>Today page</p>} />
      </Routes>
    </MemoryRouter>,
  );

  // Page 2 for both Attempts and Mistakes survives initial mount without resetting to Page 1.
  expect(within(screen.getByRole('navigation', { name: 'Attempts pages' })).getByText('Page 2 of 2')).toBeInTheDocument();
  expect(within(screen.getByRole('navigation', { name: 'Mistakes pages' })).getByText('Page 2 of 2')).toBeInTheDocument();

  // Completed plan banner renders with Back to Today link.
  const bannerStatus = screen.getByText(/Planned task complete:/).closest('[role="status"]');
  expect(bannerStatus).not.toBeNull();
  expect(bannerStatus).toHaveTextContent(/Writing task completed/i);
  const backLink = screen.getByRole('link', { name: 'Back to Today' });
  expect(backLink).toHaveAttribute('href', '/today');

  // Filtering resets attemptsPage to 1 and writes URL while preserving skill & completedPlan.
  await user.type(screen.getByRole('textbox', { name: 'Search attempts' }), 'Essay 01');
  expect(screen.getByLabelText('Review address')).toHaveTextContent('/review?skill=writing');
  expect(screen.getByLabelText('Review address')).toHaveTextContent('q=Essay+01');
  expect(screen.getByLabelText('Review address')).toHaveTextContent('completedPlan=plan-done');
  expect(screen.getByLabelText('Review address')).not.toHaveTextContent('attemptsPage=');

  // Clear filters clears URL params and storage.
  await user.clear(screen.getByRole('textbox', { name: 'Search attempts' }));
  await user.type(screen.getByRole('textbox', { name: 'Search attempts' }), 'nope');
  await user.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByLabelText('Review address')).not.toHaveTextContent('q=');

  view.unmount();
});

test('Mark review done addresses the active task in the displayed skill and keeps history references', async () => {
  const fb = mockFieldbook.current;
  fb.stateRef = { current: fb.state };
  fb.completeReview = vi.fn(completeReview);
  fb.state.errors[0].resolved = true;
  const active = {
    id: 'active', kind: 'review', skill: 'writing' as const, status: 'in_progress' as const,
    startedAt: '2026-10-10T10:00:00Z', target: { type: 'error-review' as const, errorIds: ['e1'] },
  };
  fb.state.plans = [{ ...active, id: 'other', skill: 'speaking' }, { ...active, id: 'older' }, active];
  fb.state.activePlanId = active.id;
  fb.persistNow = vi.fn().mockResolvedValue(true);
  mount();
  await userEvent.setup().click(screen.getByRole('button', { name: 'Mark review done' }));
  expect(fb.completeReview).toHaveBeenCalledWith(expect.any(Object), { planId: active.id });
  const draft = fb.persistNow.mock.calls[0][0] as MockReviewState;
  expect(draft.plans?.map(plan => plan.status)).toEqual(['in_progress', 'in_progress', 'completed']);
  expect(draft.sessions).toBe(fb.state.sessions);
  expect(draft.assessments).toBe(fb.state.assessments);
  expect(fb.state.plans[2].status).toBe('in_progress');
});

test('an unrelated speaking review cannot be finished from Writing', () => {
  mockFieldbook.current.state.plans = [{
    id: 'speaking', kind: 'review', skill: 'speaking', status: 'in_progress',
    target: { type: 'error-review', errorIds: ['e1'] },
  }];
  mount('/review?skill=writing');
  expect(screen.queryByRole('button', { name: 'Mark review done' })).not.toBeInTheDocument();
});
