import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { WritingBankPage } from './WritingBankPage';

import type { Attempt, Draft, WritingQuestion } from '../../domain/state';

type MockWritingBankFieldbook = {
  moduleStatus: { productive: string };
  state: {
    questions: WritingQuestion[];
    sessions: Partial<Attempt>[];
    drafts: Record<string, Partial<Draft>>;
    plans?: { id: string; kind: string; status: string; questionId: string }[];
    settings: { favoriteQuestions: string[] };
  };
  toggleFavorite: ReturnType<typeof vi.fn>;
  chooseQuestion: ReturnType<typeof vi.fn>;
};

const { fieldbook } = vi.hoisted(() => ({ fieldbook: { current: null as unknown as MockWritingBankFieldbook } }));
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => fieldbook.current }));
function Location() { return <output aria-label="Current URL">{useLocation().search}</output>; }
beforeEach(() => {
  fieldbook.current = {
    moduleStatus: { productive: 'ready' },
    state: {
      questions: [
        { id: 'q1', name: 'Cities', prompt: 'Discuss urban life.', type: '2', format: '', source: '' },
        { id: 'q2', name: 'Education', prompt: 'Discuss education.', type: '2', format: '', source: '' },
      ],
      sessions: [{ id: 's1', questionId: 'q1', skill: 'writing' }],
      drafts: {},
      settings: { favoriteQuestions: ['writing:q2'] },
    }, toggleFavorite: vi.fn(), chooseQuestion: vi.fn(),
  };
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); sessionStorage.clear(); });

test('shows saved attempts and writing drafts independently, without promising an unseen prompt', () => {
  const { state } = fieldbook.current;
  state.questions.push({ id: 'q3', name: 'Transit', type: '2' });
  state.sessions.push({ id: 's2', questionId: 'q2', skill: 'speaking' });
  state.drafts = {
    q1: { sections: { position: 'Keep both services.' } },
    q2: { text: ' ', sections: { pointB: '\n' }, transcript: 'Speaking only.', notes: 'Notes' },
    q3: { text: 'Commuters depend on this route.' },
  };
  render(<MemoryRouter><WritingBankPage /></MemoryRouter>);
  const [submitted, uncertain, draft] = screen.getAllByRole('article');
  expect(submitted).toHaveTextContent('Practised');
  expect(submitted).toHaveTextContent('Draft in progress');
  expect(uncertain).toHaveTextContent('Prior viewing unknown');
  expect(uncertain).not.toHaveTextContent(/Practised|Draft in progress/);
  expect(draft).toHaveTextContent('Draft in progress');
  expect(draft).not.toHaveTextContent(/Practised|Prior viewing unknown/);
  expect(screen.queryByText(/Keep both services|Commuters depend|Speaking only/)).not.toBeInTheDocument();
  fireEvent.click(within(draft).getByRole('button', { name: 'Write this' }));
  expect(fieldbook.current.chooseQuestion).toHaveBeenCalledWith('q3');
});

test('restores URL filters and grid/list preference for the bank', () => {
  render(<MemoryRouter initialEntries={['/questions?progress=unpracticed&view=list']}><WritingBankPage /></MemoryRouter>);
  expect(screen.queryByText('Cities')).not.toBeInTheDocument();
  expect(screen.getByText('Education')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'List view' })).toHaveAttribute('aria-pressed', 'true');
});

test('favorite action uses persisted context and search changes the URL', async () => {
  render(<MemoryRouter><WritingBankPage /><Location /></MemoryRouter>);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Add favourite: Cities' }));
  expect(fieldbook.current.toggleFavorite).toHaveBeenCalledWith('q1', 'writing');
  await user.type(screen.getByRole('textbox', { name: 'Search writing questions' }), 'Education');
  expect(screen.getByLabelText('Current URL')).toHaveTextContent('?q=Education');
  expect(screen.queryByText('Cities')).not.toBeInTheDocument();
});

test('question pagination preserves filters and resets when the search changes', () => {
  fieldbook.current.state.questions = Array.from({ length: 25 }, (_, index) => ({ id: `q${index + 1}`, name: `Question ${index + 1}`, prompt: 'Discuss.', type: '2', format: '' }));
  render(<MemoryRouter initialEntries={['/questions?task=2&view=list']}><WritingBankPage /><Location /></MemoryRouter>);
  expect(screen.getAllByRole('article')).toHaveLength(12);
  fireEvent.click(screen.getAllByRole('button', { name: 'Next page' })[0]);
  expect(screen.getByLabelText('Current URL')).toHaveTextContent('task=2&view=list&page=2');
  expect(screen.getByRole('heading', { name: 'Question 13' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Question 1' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Search writing questions' }), { target: { value: 'Question 25' } });
  expect(screen.getByLabelText('Current URL')).not.toHaveTextContent('page=');
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.getByRole('heading', { name: 'Question 25' })).toBeInTheDocument();
});

test('long prompts end at a word boundary and the range uses an en dash', () => {
  const long = `${'The chart shows how households in five countries spent money on food, housing and transport between 1990 and 2020, and asks you to '.repeat(2)}make comparisons where relevant.`;
  fieldbook.current.state.questions = Array.from({ length: 25 }, (_, index) => ({ id: `q${index + 1}`, name: `Question ${index + 1}`, prompt: index ? 'Discuss.' : long, type: '2', format: '' }));
  render(<MemoryRouter><WritingBankPage /></MemoryRouter>);
  const excerpt = screen.getAllByRole('article')[0].querySelector('p')!.textContent!;
  expect(excerpt.endsWith('…')).toBe(true);
  expect(excerpt.length).toBeLessThanOrEqual(176);
  expect(long.startsWith(`${excerpt.slice(0, -1)} `)).toBe(true);
  expect(screen.getAllByRole('status')[0]).toHaveTextContent('1–12 of 25');
});

test('search accepts a pasted topic with surrounding whitespace', () => {
  render(<MemoryRouter initialEntries={['/write/questions?q=%20Education%20']}><WritingBankPage /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Education' })).toBeInTheDocument();
});

test('Task 2 cards lead with the actual topic instead of the repeated task instruction', () => {
  fieldbook.current.state.questions[0].prompt = 'Write about the following topic: Discuss urban life. Give reasons for your answer.';
  render(<MemoryRouter><WritingBankPage /></MemoryRouter>);
  expect(screen.getByText('Discuss urban life. Give reasons for your answer.')).toBeInTheDocument();
  expect(screen.queryByText(/Write about the following topic:/)).not.toBeInTheDocument();
});

test('chart previews expose loading and failure states with a working retry without blocking practice', async () => {
  fieldbook.current.state.questions[0].image = 'question-assets/1342.png';
  render(<MemoryRouter><WritingBankPage /></MemoryRouter>);
  let chart = screen.getByAltText('Cities chart');
  expect(screen.getByText('Loading chart…')).toBeInTheDocument();
  fireEvent.error(chart);
  expect(screen.getByText('Chart preview unavailable')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Retry chart: Cities chart' }));
  chart = screen.getByAltText('Cities chart');
  expect(screen.queryByText('Chart preview unavailable')).not.toBeInTheDocument();
  expect(screen.getByText('Loading chart…')).toBeInTheDocument();
  fireEvent.load(chart);
  expect(screen.queryByText('Loading chart…')).not.toBeInTheDocument();
  await userEvent.click(screen.getAllByRole('button', { name: 'Write this' })[0]);
  expect(fieldbook.current.chooseQuestion).toHaveBeenCalledWith('q1');
});

test('a replacement chart starts fresh and ignores events from the old image', () => {
  fieldbook.current.state.questions[0].image = 'question-assets/1342.png';
  const view = render(<MemoryRouter><WritingBankPage /></MemoryRouter>);
  const old = screen.getByAltText('Cities chart');
  fireEvent.error(old);
  fieldbook.current.state.questions[0].image = 'question-assets/1344.png';
  view.rerender(<MemoryRouter><WritingBankPage /></MemoryRouter>);
  const next = screen.getByAltText('Cities chart');
  expect(next).not.toBe(old);
  expect(screen.queryByText('Chart preview unavailable')).not.toBeInTheDocument();
  fireEvent.load(old);
  expect(screen.getByText('Loading chart…')).toBeInTheDocument();
  fireEvent.load(next);
  expect(screen.queryByText('Loading chart…')).not.toBeInTheDocument();
});

test('chart preview timeout transitions to error and cache-busts on retry', () => {
  vi.useFakeTimers();
  fieldbook.current.state.questions[0].image = 'question-assets/slow.png';
  render(<MemoryRouter><WritingBankPage /></MemoryRouter>);
  expect(screen.getByText('Loading chart…')).toBeInTheDocument();
  act(() => { vi.advanceTimersByTime(15_000); });
  expect(screen.getByText('Chart preview unavailable')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry chart: Cities chart' }));
  expect(screen.getByAltText('Cities chart')).toHaveAttribute('src', '/question-assets/slow.png?retry=1');
  vi.useRealTimers();
});

test('identifies reserved work, a saved mock and a missing chart from the loaded evidence', () => {
  const { state } = fieldbook.current;
  state.questions[1].type = '1';
  state.plans = [{ id: 'p', kind: 'writing-mock', questionId: 'q2', status: 'pending' },
    { id: 'm', kind: 'writing-mock', questionId: 'q2', status: 'completed' }];
  state.sessions[0].planId = 'm';
  render(<MemoryRouter><WritingBankPage /></MemoryRouter>);
  const [used, reserved] = screen.getAllByRole('article');
  expect(used).toHaveTextContent('Used in a mock');
  expect(reserved).toHaveTextContent('Planned mock');
  expect(reserved).toHaveTextContent('No chart supplied');
});

test('an empty lesson filter has a direct way to clear it and keep the selected task', () => {
  render(<MemoryRouter initialEntries={['/write/questions?task=2&lesson=discussion']}><WritingBankPage /><Location /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Show all Task 2 questions' }));
  expect(screen.getByLabelText('Current URL')).toHaveTextContent('?task=2');
  expect(screen.getAllByRole('article')).toHaveLength(2);
});
