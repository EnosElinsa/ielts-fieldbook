import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { ExamAsset, ExamAttempt, ExamPaper, ExamPassage, ExamQuestion, ExamSection, ExamSentence, IntensiveSession } from '../../domain/exam/types';
import type { StudySettings } from '../../domain/state';
import { ExamReviewQueuePage } from './ExamReviewQueuePage';

type MockQueueSection = Omit<Partial<ExamSection>, 'sentences'> & { id: string; sentences: Array<Partial<ExamSentence>> };
type MockQueueCatalog = {
  schemaVersion: number;
  papers: Array<Partial<ExamPaper>>;
  sections: MockQueueSection[];
  questions: ExamQuestion[];
  assets: ExamAsset[];
  passages: ExamPassage[];
};

type MockQueueState = {
  examAttempts: Array<Partial<ExamAttempt>>;
  intensiveSessions: Array<Partial<IntensiveSession>>;
  settings: Partial<StudySettings>;
};

const mocks = vi.hoisted(() => ({
  state: null as unknown as MockQueueState,
  catalog: null as unknown as MockQueueCatalog,
  load: vi.fn(),
  loadSections: vi.fn(),
}));
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => ({ state: mocks.state }) }));
vi.mock('../../storage/examCatalog', async importOriginal => ({ ...await importOriginal<typeof import('../../storage/examCatalog')>(), loadExamCatalog: (...args: unknown[]) => mocks.load(...args), loadExamSections: (...args: unknown[]) => mocks.loadSections(...args) }));
beforeEach(() => {
  mocks.state = { examAttempts: [
    { id: 'wrong', skill: 'reading', sourceId: 'part', sectionIds: ['part'], mode: 'practice', status: 'completed', score: 1, total: 2, results: { q1: true, q2: false }, updatedAt: '2026-10-01', errorReasons: { q2: 'Missed paraphrase' } },
    { id: 'listen', skill: 'listening', sectionIds: ['audio'], mode: 'practice', status: 'completed', results: {}, updatedAt: '2026-10-02' },
  ], intensiveSessions: [], settings: {} };
  mocks.catalog = { schemaVersion: 1, papers: [{ id: 'paper', book: 8, test: 1, title: 'Cambridge 8 Test 1' }], sections: [
    { id: 'part', paperId: 'paper', title: 'Garden', skill: 'reading', sentences: [] },
    { id: 'audio', paperId: 'paper', title: 'Part 1', skill: 'listening', sentences: [{ id: 's1' }, { id: 's2' }] },
  ], questions: [], assets: [], passages: [] };
  mocks.load.mockReset().mockImplementation(async () => mocks.catalog);
  mocks.loadSections.mockReset().mockImplementation(async (ids: string[]) => ({ ...mocks.catalog, sections: mocks.catalog.sections.filter((row) => ids.includes(row.id)) }));
});
afterEach(cleanup);
test('a disputed historical mark remains accessible without being presented as a mistake', async () => {
  const attempt = mocks.state.examAttempts[0];
  attempt.questionSnapshot = [{ id: 'q2', type: 'gap', number: 2, instructions: 'ONE WORD ONLY', answer: 'two words' } as ExamQuestion];
  render(<MemoryRouter><ExamReviewQueuePage skill="reading" /></MemoryRouter>);
  expect(screen.getByRole('button', { name: 'With mistakes (0)' })).toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole('button', { name: 'View all attempts' }));
  expect(await screen.findByText('Garden')).toBeInTheDocument();
  expect(screen.getByText(/1 \/ 2 marks · pending review/)).toBeInTheDocument();
  expect(screen.queryByText('Missed paraphrase')).not.toBeInTheDocument();
  expect(attempt.results).toEqual({ q1: true, q2: false });
});
test('reading review queue presents only reading attempts with retained wrong reasons', async () => { render(<MemoryRouter><ExamReviewQueuePage skill="reading" /></MemoryRouter>); expect(await screen.findByText('Garden')).toBeInTheDocument(); expect(screen.getByText('Missed paraphrase')).toBeInTheDocument(); expect(screen.getByRole('link', { name: /Review attempt/ })).toHaveAttribute('href', '/reading/review/wrong'); expect(screen.queryByRole('link', { name: /listen/ })).not.toBeInTheDocument(); });

test('no wrong answers offers a direct path to completed attempts including mocks', async () => {
  mocks.state.examAttempts[0] = { ...mocks.state.examAttempts[0], mode: 'mock', sourceId: 'paper', results: { q1: true, q2: true }, score: 2 };
  render(<MemoryRouter><ExamReviewQueuePage skill="reading" /></MemoryRouter>);
  await userEvent.setup().click(screen.getByRole('button', { name: 'View all attempts' }));
  expect(await screen.findByText('Cambridge 8 Test 1')).toBeInTheDocument();
  expect(screen.getByText('All correct')).toBeInTheDocument();
  expect(screen.getByText('Full mock')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'All attempts (1)' })).toHaveAttribute('aria-pressed', 'true');
});

test('source failure preserves saved review navigation and can retry metadata', async () => {
  mocks.load.mockRejectedValueOnce(new Error('Offline'));
  render(<MemoryRouter><ExamReviewQueuePage skill="reading" /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Your saved reviews remain available');
  const retryReviewLink = screen.getByRole('link', { name: /^Review attempt: Saved passage practice · 1 Oct$/ });
  expect(retryReviewLink).toHaveAttribute('href', '/reading/review/wrong');
  expect(retryReviewLink.getAttribute('aria-label')).not.toContain('wrong');
  await userEvent.setup().click(screen.getByRole('button', { name: 'Retry source details' }));
  expect(await screen.findByText('Garden')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  expect(mocks.load).toHaveBeenCalledTimes(2);
});

test('due listening reviews identify their paper and sentence and preserve the sentence destination', async () => {
  mocks.load.mockImplementation(async () => ({ ...mocks.catalog, sections: mocks.catalog.sections.map((row) => ({ ...row, sentences: [] })) }));
  mocks.state.intensiveSessions = [
    { id: 'correct', sectionId: 'audio', sentenceId: 's1', completedAt: '2026-01-01', nextReviewAt: '2026-01-02', dictationResult: 'correct', errorReasons: [] },
    { id: 'excluded', sectionId: 'audio', sentenceId: 's1', completedAt: '2026-01-01', nextReviewAt: '2026-01-02', dictationResult: 'wrong', reviewEnabled: false, errorReasons: [] },
    { id: 'due', sectionId: 'audio', sentenceId: 's2', completedAt: '2026-01-01', nextReviewAt: '2026-01-02', errorReasons: ['Weak forms'] },
    { id: 'future', sectionId: 'audio', sentenceId: 's1', completedAt: '2026-01-01', nextReviewAt: '2099-01-02', errorReasons: [] },
  ];
  render(<MemoryRouter><ExamReviewQueuePage skill="listening" /></MemoryRouter>);
  expect(await screen.findByText('Part 1 · Sentence 2')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Cambridge 8 \/ Test 1 Part 1 · Sentence 2 Weak forms/ })).toHaveAttribute('href', '/listening/intensive/audio?sentence=s2&review=sentence&returnTo=%2F');
  expect(screen.getByText('1 sentence due')).toBeInTheDocument();
  expect(mocks.loadSections).toHaveBeenCalledWith(['audio'], { force: false });
  expect(screen.queryByText('Part 1 · Sentence 1')).not.toBeInTheDocument();
});

test('attempt filters are scoped below due sentence reviews and count attempts with mistakes', async () => {
  mocks.state.examAttempts = [{ ...mocks.state.examAttempts[0], skill: 'listening', results: { q1: false, q2: false } }];
  mocks.state.intensiveSessions = [{ id: 'due', sectionId: 'audio', sentenceId: 's2', completedAt: '2026-01-01', nextReviewAt: '2026-01-02', errorReasons: [] }];
  render(<MemoryRouter><ExamReviewQueuePage skill="listening" /></MemoryRouter>);
  const sentences = await screen.findByRole('region', { name: 'Sentence reviews' });
  const attempts = screen.getByRole('region', { name: 'Practice attempts' });
  expect(within(attempts).getByRole('group', { name: 'Practice attempt filter' })).toBeInTheDocument();
  expect(within(attempts).getByRole('button', { name: 'With mistakes (1)' })).toBeInTheDocument();
  expect(sentences.compareDocumentPosition(attempts) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'All attempts (1)' }));
  expect(within(sentences).getByRole('link', { name: /Sentence 2/ })).toBeInTheDocument();
});

test('a due sentence with no ordinary attempts has an accurate separate empty state', async () => {
  mocks.state.examAttempts = [];
  mocks.state.intensiveSessions = [{ id: 'due', sectionId: 'audio', sentenceId: 's2', completedAt: '2026-01-01', nextReviewAt: '2026-01-02', errorReasons: [] }];
  render(<MemoryRouter><ExamReviewQueuePage skill="listening" /></MemoryRouter>);
  expect(await screen.findByText('1 sentence due')).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Practice attempts' })).getByText('No practice attempts yet.')).toBeInTheDocument();
  expect(screen.queryByText('No incorrect answers to review.')).not.toBeInTheDocument();
});

test('a completed attempt without results is never described as all correct', async () => {
  render(<MemoryRouter><ExamReviewQueuePage skill="listening" /></MemoryRouter>);
  await userEvent.click(screen.getByRole('button', { name: 'View all attempts' }));
  expect(await screen.findByText('Part 1')).toBeInTheDocument();
  expect(screen.getByText('Results unavailable')).toBeInTheDocument();
  expect(screen.queryByText('All correct')).not.toBeInTheDocument();
  expect(screen.queryByText(/— \/ —/)).not.toBeInTheDocument();
  const listenReviewLink = screen.getByRole('link', { name: /^Review attempt: Part 1 · Cambridge 8 \/ Test 1 · 2 Oct$/ });
  expect(listenReviewLink).toHaveAttribute('href', '/listening/review/listen');
  expect(listenReviewLink.getAttribute('aria-label')).not.toContain('listen');
});

test('paginates completed practice attempts over 12 per page without raw UUID aria-labels', async () => {
  const user = userEvent.setup();
  mocks.state.examAttempts = Array.from({ length: 14 }, (_, index) => ({
    id: `attempt-uuid-${index + 1}`,
    skill: 'reading',
    sourceId: 'part',
    sectionIds: ['part'],
    mode: 'practice',
    status: 'completed',
    score: 1,
    total: 2,
    results: { q1: true, q2: false },
    updatedAt: `2026-10-${String(20 - index).padStart(2, '0')}`,
  }));
  render(<MemoryRouter><ExamReviewQueuePage skill="reading" /></MemoryRouter>);
  const attemptsRegion = await screen.findByRole('region', { name: 'Practice attempts' });
  const nav = within(attemptsRegion).getByRole('navigation', { name: 'Practice attempt pages' });
  expect(within(attemptsRegion).getAllByRole('article')).toHaveLength(12);
  expect(within(nav).getByText('Page 1 of 2')).toBeInTheDocument();
  for (const link of within(attemptsRegion).getAllByRole('link', { name: /^Review attempt:/ })) {
    expect(link.getAttribute('aria-label')).not.toMatch(/attempt-uuid-/);
  }
  await user.click(within(nav).getByRole('button', { name: 'Next page' }));
  expect(within(attemptsRegion).getAllByRole('article')).toHaveLength(2);
  expect(within(nav).getByText('Page 2 of 2')).toBeInTheDocument();
});

test('paginates due listening sentence reviews and only loads sections on the active page', async () => {
  const user = userEvent.setup();
  const sections = Array.from({ length: 14 }, (_, index) => ({
    id: `audio-${index + 1}`,
    paperId: 'paper',
    title: `Part ${index + 1}`,
    skill: 'listening' as const,
    sentences: [{ id: `s-${index + 1}` }],
  }));
  mocks.catalog = { ...mocks.catalog, sections };
  mocks.state.examAttempts = [];
  mocks.state.intensiveSessions = sections.map((section, index) => ({
    id: `due-${index + 1}`,
    sectionId: section.id,
    sentenceId: `s-${index + 1}`,
    completedAt: '2026-01-01',
    nextReviewAt: `2026-01-${String(index + 2).padStart(2, '0')}`,
    errorReasons: [],
  }));
  render(<MemoryRouter><ExamReviewQueuePage skill="listening" /></MemoryRouter>);
  const sentencesRegion = await screen.findByRole('region', { name: 'Sentence reviews' });
  const nav = within(sentencesRegion).getByRole('navigation', { name: 'Sentence review pages' });
  expect(within(nav).getByText('Page 1 of 2')).toBeInTheDocument();
  expect(within(sentencesRegion).getAllByRole('link')).toHaveLength(12);

  const firstPageIds = mocks.loadSections.mock.calls.at(-1)?.[0] as string[];
  expect(firstPageIds).toHaveLength(12);
  expect(firstPageIds).not.toContain('audio-13');
  expect(firstPageIds).not.toContain('audio-14');

  await user.click(within(nav).getByRole('button', { name: 'Next page' }));
  await waitFor(() => {
    const secondPageIds = mocks.loadSections.mock.calls.at(-1)?.[0] as string[];
    expect(secondPageIds).toEqual(['audio-13', 'audio-14']);
  });
  expect(within(sentencesRegion).getAllByRole('link')).toHaveLength(2);
  expect(within(nav).getByText('Page 2 of 2')).toBeInTheDocument();
});

test('persists filter, duePage, and page in URL search params across mount and back-navigation without resetting', async () => {
  const user = userEvent.setup();
  const sections = Array.from({ length: 14 }, (_, index) => ({
    id: `audio-${index + 1}`,
    paperId: 'paper',
    title: `Part ${index + 1}`,
    skill: 'listening' as const,
    sentences: [{ id: `s-${index + 1}` }],
  }));
  mocks.catalog = { ...mocks.catalog, sections };
  mocks.state.intensiveSessions = sections.map((section, index) => ({
    id: `due-${index + 1}`,
    sectionId: section.id,
    sentenceId: `s-${index + 1}`,
    completedAt: '2026-01-01',
    nextReviewAt: `2026-01-${String(index + 2).padStart(2, '0')}`,
    errorReasons: [],
  }));
  mocks.state.examAttempts = Array.from({ length: 14 }, (_, index) => ({
    id: `listen-attempt-${index + 1}`,
    skill: 'listening',
    sourceId: 'audio-1',
    sectionIds: ['audio-1'],
    mode: 'practice',
    status: 'completed',
    score: 2,
    total: 2,
    results: { q1: true, q2: true },
    updatedAt: `2026-10-${String(20 - index).padStart(2, '0')}`,
  }));

  function Probe() {
    const location = useLocation();
    const navigate = useNavigate();
    return (
      <>
        <output aria-label="Queue URL">{location.pathname + location.search}</output>
        <button type="button" onClick={() => navigate(-1)}>Go back</button>
      </>
    );
  }

  render(
    <MemoryRouter initialEntries={['/listening/review?filter=all&duePage=2&page=2']}>
      <Routes>
        <Route path="/listening/review" element={<ExamReviewQueuePage skill="listening" />} />
        <Route path="/listening/review/:attemptId" element={<div>Attempt detail</div>} />
      </Routes>
      <Probe />
    </MemoryRouter>,
  );

  const sentencesRegion = await screen.findByRole('region', { name: 'Sentence reviews' });
  const attemptsRegion = screen.getByRole('region', { name: 'Practice attempts' });
  expect(within(attemptsRegion).getByRole('button', { name: 'All attempts (14)' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(sentencesRegion).getByText('Page 2 of 2')).toBeInTheDocument();
  expect(within(attemptsRegion).getByText('Page 2 of 2')).toBeInTheDocument();
  expect(screen.getByLabelText('Queue URL')).toHaveTextContent('/listening/review?filter=all&duePage=2&page=2');

  // Navigate to an attempt and back: filter & pages must remain intact
  const reviewLinks = within(attemptsRegion).getAllByRole('link', { name: /^Review attempt:/ });
  await user.click(reviewLinks[0]);
  expect(await screen.findByText('Attempt detail')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Go back' }));
  const restoredAttempts = await screen.findByRole('region', { name: 'Practice attempts' });
  expect(within(restoredAttempts).getByText('Page 2 of 2')).toBeInTheDocument();
  expect(within(screen.getByRole('region', { name: 'Sentence reviews' })).getByText('Page 2 of 2')).toBeInTheDocument();
  expect(screen.getByLabelText('Queue URL')).toHaveTextContent('/listening/review?filter=all&duePage=2&page=2');

  // Changing filter resets attempt page and omits default 'wrong' param while keeping duePage=2
  await user.click(within(restoredAttempts).getByRole('button', { name: 'With mistakes (0)' }));
  await waitFor(() => {
    const url = screen.getByLabelText('Queue URL').textContent || '';
    expect(url).toBe('/listening/review?duePage=2');
  });
});
