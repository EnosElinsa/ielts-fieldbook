import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { AssessmentRecord, AssessmentVocabularySuggestion, Attempt, ErrorItem, SpeakingTopic, WritingQuestion } from '../../domain/state';
import { AssessmentDetailPage } from './AssessmentDetailPage';

type MockAssessmentRow = Omit<Partial<AssessmentRecord>, 'vocabularySuggestionsList'> & {
  vocabularySuggestionsList?: Array<Partial<AssessmentVocabularySuggestion>>;
};

const mock = vi.hoisted(() => ({ fb: {
  state: {
    assessments: [
      { id: 'a', skill: 'speaking', sessionId: 's', date: '2026-10-13', overall: '6' },
      { id: 'w', skill: 'writing', sessionId: 'ws', task: 'Task 2', date: '2026-10-03T09:00:00.000Z', overall: '6.0', editRows: [{ original: 'a', revised: 'b', reason: 'c', tag: 'TR-DEVELOP' }] },
    ] as MockAssessmentRow[],
    sessions: [
      { id: 's', skill: 'speaking', questionId: 'topic', name: 'Original answer', essay: 'Original', date: '2026-10-12' },
      { id: 'r', skill: 'speaking', questionId: 'topic', name: 'Retake', essay: 'Improved', parentSessionId: 's', date: '2026-10-13' },
      { id: 'ws', skill: 'writing', questionId: '1343', name: 'C21T1 社会类', essay: 'Housing essay', words: 2, date: '2026-10-02' },
    ] as Array<Partial<Attempt>>,
    questions: [] as Array<Partial<WritingQuestion>>,
    errors: [] as Array<Partial<ErrorItem>>,
    speakingTopics: [{ id: 'topic', title: 'A trip' }] as Array<Partial<SpeakingTopic>>,
  },
  startTargetedPractice: vi.fn(), downloadFile: vi.fn(), buildSpeakingAssessmentRequest: vi.fn(() => 'Retake request'), openFeedbackImport: vi.fn(), toast: vi.fn(),
} }));
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mock.fb }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
test('speaking feedback returns to speaking review and exports the latest unmarked retake', async () => {
  render(<MemoryRouter initialEntries={['/review/a']}><Routes><Route path="/review/:id" element={<AssessmentDetailPage />} /></Routes></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Back to review' })).toHaveAttribute('href', '/review?skill=speaking');
  await userEvent.click(screen.getByRole('button', { name: 'Request feedback for retake' }));
  expect(mock.fb.buildSpeakingAssessmentRequest).toHaveBeenCalledWith(mock.fb.state.sessions[1], mock.fb.state.speakingTopics[0]);
  expect(mock.fb.downloadFile).toHaveBeenCalledWith('ielts-assessment-request-r.md', 'Retake request', 'text/markdown');
});

const show = (path: string) => render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/review/:id" element={<AssessmentDetailPage />} /></Routes></MemoryRouter>);

test('only the first verifiable edit offers a related skill, an exact correction and a copy of its source', async () => {
  const { state } = mock.fb;
  const source = { id: 'chart', type: '1', name: 'Housing', skill: 'writing', questionId: 'chart-q', essay: 'Rent fell.', practiceMode: 'overview' } as const;
  state.sessions.push(source);
  state.questions.push({ id: 'chart-q', type: '1', format: 'Bar chart', prompt: 'Compare rents.' });
  state.assessments.push({
    id: 'chart-report', sessionId: 'chart', skill: 'writing', overall: '6.5', date: '2026-10-13',
    criteria: [{ name: 'Task Achievement', score: 'needs work', evidence: 'One group missing.' }],
    editRows: [
      { original: 'No such text.', revised: 'Unverified.', reason: 'Invented.', tag: 'TA' },
      { original: 'Rent fell.', revised: 'Rents fell in both cities.', reason: 'Name the groups.', tag: 'TA' },
    ],
  });
  state.errors.push({ id: 'chart-report-error-1', sourceSessionId: 'chart', sourceAssessmentId: 'chart-report', text: 'Rent fell. → Rents fell in both cities.', next: 'Rents fell in both cities.' });
  show('/review/chart-report');
  expect(screen.getByRole('link', { name: 'Practise a related skill' })).toHaveAttribute('href', '/write/learn?task=1&lesson=bar&skill=1&report=chart-report&edit=1');
  expect(screen.getByText('Quote not found in the saved script')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Add' })).toHaveLength(1);
  expect(screen.getByText('needs work')).toBeInTheDocument();
  expect(screen.queryByText('Overall band')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Rewrite' }));
  expect(mock.fb.startTargetedPractice).toHaveBeenCalledWith(source, 'chart-report-error-1');
});

test('feedback for an old version compares only direct same-question rewrites and marks the changed span', () => {
  mock.fb.state.sessions.push(
    { id: 'new', skill: 'writing', questionId: '1343', parentSessionId: 'ws', date: '2026-10-03T08:00:00.000Z', essay: 'Housing argument' },
    { id: 'wrong', skill: 'writing', questionId: 'other', parentSessionId: 'ws', date: '2026-10-04', essay: 'Unrelated content' },
  );
  const view = show('/review/w');
  expect(screen.getByRole('link', { name: 'Practise a related skill' })).toHaveAttribute('href', '/write/learn?task=2&lesson=discussion&skill=1&report=w&edit=0');
  expect(screen.getByText(/before this feedback arrived/)).toBeInTheDocument();
  expect(screen.queryByText('Unrelated content')).not.toBeInTheDocument();
  expect(Array.from(view.container.querySelectorAll('mark'), node => node.textContent)).toEqual(['essay', 'argument']);
});

test('the next unresolved exact quote takes priority and returning from Learn focuses the referenced edit', async () => {
  const { state } = mock.fb;
  const source = { id: 'art', skill: 'writing', type: '2', name: 'Art', essay: 'Art matters. Artists work.' } as const;
  state.sessions.push(source);
  const rows = [
    { original: 'Art matters.', revised: 'Art can help local shops.', reason: 'Specify who benefits.', tag: 'TR' },
    { original: 'Artists work.', revised: 'Artists attract visitors.', reason: 'Explain the mechanism.', tag: 'TR' },
  ];
  state.assessments.push({ id: 'art-review', sessionId: source.id, skill: 'writing', editRows: rows });
  rows.forEach((row, index) => state.errors.push({
    id: `art-review-error-${index}`, sourceSessionId: source.id, sourceAssessmentId: 'art-review',
    text: `${row.original} → ${row.revised}`, next: row.revised, resolved: index === 0,
  }));
  show('/review/art-review#edit-1');
  expect(document.activeElement).toHaveAttribute('id', 'edit-1');
  expect(screen.getByRole('link', { name: 'Practise a related skill' })).toHaveAttribute('href', '/write/learn?task=2&lesson=discussion&skill=1&report=art-review&edit=1');
  await userEvent.click(screen.getByRole('button', { name: 'Rewrite' }));
  expect(mock.fb.startTargetedPractice).toHaveBeenCalledWith(source, 'art-review-error-1');
});

test('a contradictory historic report can be read but does not point to an unrelated script or skill', () => {
  mock.fb.state.assessments.push({
    id: 'detached', sessionId: 'ws', candidateResponse: 'Another script.', task: 'Task 2', summary: 'Saved notes.',
    editRows: [{ original: 'Housing', revised: 'Homes', reason: 'Lexis', tag: 'LR' }],
  });
  show('/review/detached');
  expect(screen.getByText(/no matching saved script/)).toBeInTheDocument();
  expect(screen.getByText('Saved notes.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Practise a related skill' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Rewrite' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
});

test('the score report title uses the translated session name and the header shows only the date', () => {
  const view = show('/review/w');
  expect(screen.getByRole('heading', { level: 2, name: 'C21T1 Society' })).toBeInTheDocument();
  expect(view.container.querySelector('.page-tools p')).not.toHaveTextContent('Overall');
  expect(screen.getByText('Overall band')).toBeInTheDocument();
  expect(screen.getByText('TR-DEVELOP')).toHaveClass('edit-tag');
});

test('an unknown score id explains the account boundary and links back to review', () => {
  show('/review/missing');
  expect(screen.getByRole('heading', { name: "This score report isn't in your account" })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Back to review' })).toHaveAttribute('href', '/review');
});

test('edit table exposes caption, column scopes, and row-associated Add and Save buttons', () => {
  mock.fb.state.assessments[1] = {
    ...mock.fb.state.assessments[1],
    vocabularySuggestionsList: [{ category: 'phrase', term: 'urban density', meaning: 'concentration of housing' }],
  };
  const view = show('/review/w');
  const table = view.container.querySelector('.edit-table')!;
  expect(table.querySelector('caption')).toHaveTextContent('Line-by-line edits');
  const headers = Array.from(table.querySelectorAll('th'));
  expect(headers).toHaveLength(5);
  headers.forEach(th => expect(th).toHaveAttribute('scope', 'col'));
  expect(screen.getByRole('button', { name: 'Add' })).toHaveAccessibleDescription('b');
  expect(screen.getByRole('button', { name: 'Save' })).toHaveAccessibleDescription('urban density');
});

test('speaking retake with audioAssessed=true forwards { audioAssessed: true } to buildSpeakingAssessmentRequest', async () => {
  mock.fb.state.sessions[1] = { ...mock.fb.state.sessions[1], audioAssessed: true };
  render(<MemoryRouter initialEntries={['/review/a']}><Routes><Route path="/review/:id" element={<AssessmentDetailPage />} /></Routes></MemoryRouter>);
  await userEvent.click(screen.getByRole('button', { name: 'Request feedback for retake' }));
  expect(mock.fb.buildSpeakingAssessmentRequest).toHaveBeenCalledWith(
    mock.fb.state.sessions[1],
    mock.fb.state.speakingTopics[0],
    { audioAssessed: true },
  );
});
