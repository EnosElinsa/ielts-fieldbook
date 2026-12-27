import { selectChoice } from '../../../tests/selectChoice';
import { beginAccountLoad } from '../../storage/accountIdentity';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { emptyState } from '../../domain';
import type { PlanningEvidence } from '../../domain/planningEvidence';
import type { Attempt, StudyState } from '../../domain/state';
import { VOCABULARY_CATALOG, type CatalogBook } from '../../domain/vocabulary/catalog';
import { needsStudySetup, StudySetup } from './StudySetup';

const mock = vi.hoisted(() => ({
  state: null as unknown as StudyState,
  save: vi.fn(),
  persistNow: vi.fn(),
  ensureAccountModule: vi.fn(),
  loadVocabularyCatalog: vi.fn(),
  order: [] as string[],
}));
vi.mock('../../context/FieldbookContext', () => ({
  useFieldbook: () => ({
    state: mock.state,
    stateRef: { current: mock.state },
    saveStudySettings: mock.save,
    persistNow: mock.persistNow,
    ensureAccountModule: mock.ensureAccountModule,
    loadVocabularyCatalog: mock.loadVocabularyCatalog,
  }),
}));
vi.mock('../../storage/remote', () => ({ accountId: () => 'test-account' }));
beforeEach(() => {
  mock.state = emptyState();
  mock.order = [];
  mock.save.mockReset().mockImplementation(async () => { mock.order.push('saveStudySettings'); return true; });
  mock.persistNow.mockReset().mockImplementation(async () => { mock.order.push('persistNow'); return true; });
  mock.ensureAccountModule.mockReset().mockImplementation(async () => { mock.order.push('ensureAccountModule'); return true; });
  mock.loadVocabularyCatalog.mockReset().mockImplementation(async () => { mock.order.push('loadVocabularyCatalog'); return true; });
});
afterEach(cleanup);
const mount = () => render(<MemoryRouter><StudySetup /></MemoryRouter>);

test('existing learning, a personal target, or completed setup preserves the normal Today view', () => {
  expect(needsStudySetup(mock.state)).toBe(true);
  mock.state.sessions.push({ id: 'attempt' } as Attempt);
  expect(needsStudySetup(mock.state)).toBe(false);
  mock.state = emptyState(); mock.state.settings.targetBand = '7';
  expect(needsStudySetup(mock.state)).toBe(false);
  mock.state = emptyState(); mock.state.settings.studySetupCompletedAt = '2026-10-14';
  expect(needsStudySetup(mock.state)).toBe(false);
});

test('saves selected time and skills through the existing study-plan transaction', async () => {
  mount(); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '45 min' }));
  await user.click(screen.getByRole('checkbox', { name: 'Speaking' }));
  await user.click(screen.getByRole('button', { name: 'Save study plan' }));
  await waitFor(() => expect(mock.save).toHaveBeenCalledOnce());
  expect(mock.save.mock.calls[0][0]).toMatchObject({ dailyMinutes: 45, skills: ['writing', 'reading', 'listening'], studySetupCompletedAt: expect.any(String) });
  expect(screen.queryByRole('heading', { name: 'Your study plan' })).not.toBeInTheDocument();
});

test('failed setup retains selected values and offers retry instead of dismissing itself', async () => {
  mock.save.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  mount(); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '60 min' }));
  await user.click(screen.getByRole('button', { name: 'Save study plan' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved');
  expect(screen.getByRole('spinbutton', { name: 'Minutes a day' })).toHaveValue(60);
  await user.click(screen.getByRole('button', { name: 'Retry save' }));
  expect(mock.save).toHaveBeenCalledTimes(2);
});

test('a schedule with no days cannot be submitted and current-plan acceptance ignores unsaved edits', async () => {
  mount(); const user = userEvent.setup();
  for (const label of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) await user.click(screen.getByRole('checkbox', { name: label }));
  await user.click(screen.getByRole('button', { name: 'Save study plan' }));
  expect(screen.getByRole('alert')).toHaveTextContent('at least one study day');
  expect(mock.save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Use current plan' }));
  expect(mock.save).toHaveBeenCalledWith({ studySetupCompletedAt: expect.any(String) });
});

test('needsStudySetup stays false when remote planningEvidence exists or skills are explicitly empty', () => {
  const withEvidence: StudyState = {
    ...emptyState(),
    planningEvidence: [{ id: 'sessions', rows: [{ id: 's1' }] } as PlanningEvidence],
  };
  expect(needsStudySetup(withEvidence)).toBe(false);

  const vocabOnly: StudyState = {
    ...emptyState(),
    settings: { ...emptyState().settings, skills: [] },
  };
  expect(needsStudySetup(vocabOnly)).toBe(false);
});

test('allows saving a vocabulary-only plan with 100% auto ratio, restores 20% when re-selecting a skill, and sets min=today on exam date', async () => {
  mount();
  const user = userEvent.setup();
  for (const label of ['Writing', 'Speaking', 'Reading', 'Listening']) {
    await user.click(screen.getByRole('checkbox', { name: label }));
  }
  await user.click(screen.getByRole('button', { name: 'Save study plan' }));
  await waitFor(() => expect(mock.save).toHaveBeenCalledOnce());
  expect(mock.save.mock.calls[0][0]).toMatchObject({
    skills: [],
    planning: expect.objectContaining({ vocabularyMode: 'ratio', vocabularyPercent: 100 }),
  });

  cleanup();
  mock.save.mockReset().mockResolvedValue(true);
  mount();
  for (const label of ['Writing', 'Speaking', 'Reading', 'Listening']) {
    await user.click(screen.getByRole('checkbox', { name: label }));
  }
  await user.click(screen.getByRole('checkbox', { name: 'Reading' }));
  await user.click(screen.getByRole('button', { name: 'Save study plan' }));
  await waitFor(() => expect(mock.save).toHaveBeenCalledOnce());
  expect(mock.save.mock.calls[0][0]).toMatchObject({
    skills: ['reading'],
  });
  expect(mock.save.mock.calls[0][0].planning?.vocabularyPercent).not.toBe(100);

  cleanup();
  mount();
  await user.click(screen.getByText('Exam target (optional)'));
  const examDateInput = screen.getByLabelText('Exam date');
  const today = new Date().toLocaleDateString('en-CA');
  await user.type(examDateInput, '2020-01-01');
  await user.tab();
  expect(screen.getByText(new RegExp(`on or after ${today}`))).toBeInTheDocument();
  expect(examDateInput).toHaveValue('');
});

test.each(['account reload', 'catalogue failure'] as const)(
  'setup cannot enrol the book or save the plan after %s',
  async reason => {
    const book = VOCABULARY_CATALOG.books.find(item => item.contentStatus !== 'coming-soon')!;
    let finish!: (loaded: boolean) => void;
    const pending = new Promise<boolean>(resolve => { finish = resolve; });
    mock.loadVocabularyCatalog.mockReturnValueOnce(pending);
    mount();
    const user = userEvent.setup();
    await selectChoice(screen.getByRole('combobox', { name: /Wordbook focus/i }), book.title);
    await user.click(screen.getByRole('button', { name: 'Save study plan' }));
    await waitFor(() => expect(mock.loadVocabularyCatalog).toHaveBeenCalledWith(book.id));
    if (reason === 'account reload') beginAccountLoad();
    await act(async () => { finish(reason !== 'catalogue failure'); await pending; });
    expect(mock.persistNow).not.toHaveBeenCalled();
    expect(mock.save).not.toHaveBeenCalled();
    if (reason === 'catalogue failure') expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
  },
);

test('selecting a Wordbook focus enrolls and persists wordbook collections before saveStudySettings', async () => {
  const originalBooks = [...VOCABULARY_CATALOG.books];
  VOCABULARY_CATALOG.books.splice(0, VOCABULARY_CATALOG.books.length, {
    id: 'ielts-core',
    title: 'IELTS Core Vocabulary',
    contentStatus: 'available',
  } as CatalogBook);
  try {
    mount();
    const user = userEvent.setup();
    const picker = screen.getByRole('combobox', { name: /Wordbook focus/i });
    expect(picker).toHaveTextContent(/Decide later/i);
    await selectChoice(picker, 'IELTS Core Vocabulary');
    await user.click(screen.getByRole('button', { name: 'Save study plan' }));
    await waitFor(() => expect(mock.save).toHaveBeenCalledOnce());

    expect(mock.ensureAccountModule).toHaveBeenCalledWith('vocabularyCore');
    expect(mock.loadVocabularyCatalog).toHaveBeenCalledWith('ielts-core');
    expect(mock.persistNow).toHaveBeenCalledWith(
      expect.objectContaining({ wordbookEnrollments: expect.arrayContaining([expect.objectContaining({ bookId: 'ielts-core' })]) }),
      { collections: ['wordbookEnrollments', 'vocabulary', 'vocabularyStates'] },
    );
    expect(mock.order.indexOf('persistNow')).toBeGreaterThan(-1);
    expect(mock.order.indexOf('persistNow')).toBeLessThan(mock.order.indexOf('saveStudySettings'));
    expect(mock.save.mock.calls[0][0]).toMatchObject({
      planning: expect.objectContaining({ wordbookOrder: ['ielts-core'] }),
      vocabulary: expect.objectContaining({ preferredBookId: 'ielts-core' }),
    });
  } finally {
    VOCABULARY_CATALOG.books.splice(0, VOCABULARY_CATALOG.books.length, ...originalBooks);
  }
});
