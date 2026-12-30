import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { emptyState } from '../../domain';
import { WritingDeskPage } from './WritingDeskPage';

import type { Attempt, ErrorItem } from '../../domain/state';

type WritingDeskExtraState = {
  sessions?: Partial<Attempt>[];
  errors?: Partial<ErrorItem>[];
  drafts?: Record<string, { parentSessionId: string; targetErrorIds: string[] }>;
  activePlanId?: string;
  plans?: { id: string; kind: string; status: string }[];
};

const { persistNow, setWritingDraft, scheduleDraftPersist, flushDraftPersist, toast, navigate, chooseQuestion, startTargetedPractice, saveState } = vi.hoisted(() => ({
  persistNow: vi.fn(),
  setWritingDraft: vi.fn(),
  scheduleDraftPersist: vi.fn(),
  flushDraftPersist: vi.fn(() => null),
  toast: vi.fn(),
  navigate: vi.fn(),
  chooseQuestion: vi.fn(),
  startTargetedPractice: vi.fn(),
  saveState: { status: undefined as string | undefined, owner: 'one', type: '2', mode: 'full', format: 'Essay', image: '', extra: null as WritingDeskExtraState | null },
}));
vi.mock('../../storage/remote', () => ({accountId: () => saveState.owner}));

vi.mock('../../context/FieldbookContext', () => ({
  useFieldbook: () => {
    const selected = {
      id: '1',
      type: saveState.type,
      name: 'Essay',
      prompt: 'Discuss.',
      image: saveState.image || '',
      format: saveState.format,
      source: '',
    };
    const state = {
      ...emptyState(),
      questions: [selected, { id: '2', type: saveState.type, name: 'Second', prompt: 'Second prompt.', image: '', format: 'Essay', source: '' }],
      ...(saveState.extra || {}),
    };
    return {
      state,
      draftSaveStatus: () => saveState.status || 'saved',
      stateRef: { current: state },
      selectedQuestion: selected,
      currentDeskMode: () => saveState.mode,
      writingDraft: () => '',
      speakingDraft: () => ({ parentSessionId: null }),
      wordCount: (value: string) => (String(value || '').trim() ? String(value).trim().split(/\s+/).length : 0),
      setWritingDraft,
      scheduleDraftPersist,
      flushDraftPersist,
      persistNow,
      toast,
      navigate,
      chooseQuestion,
      selectWritingQuestion: () => state.questions[1],
      startTargetedPractice,
      setChecklistToastNeeded: vi.fn(),
      setPendingAttempt: vi.fn(),
      openModal: vi.fn(),
      setViewedSession: vi.fn(),
    };
  },
}));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  persistNow.mockReset();
  setWritingDraft.mockReset();
  scheduleDraftPersist.mockReset();
  flushDraftPersist.mockReset();
  flushDraftPersist.mockReturnValue(null);
  toast.mockReset();
  navigate.mockReset();
  chooseQuestion.mockReset();
  startTargetedPractice.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  saveState.status = undefined;
  saveState.owner = 'one';
  saveState.type = '2';
  saveState.mode = 'full';
  saveState.format = 'Essay';
  saveState.image = '';
  saveState.extra = null;
});

test('an outline shows its own word limit and explains each supporting idea', () => {
  saveState.mode = 'outline';
  render(<WritingDeskPage />);
  expect(screen.getByRole('heading', { name: 'Task 2 outline' })).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'Your position' })).toHaveAccessibleDescription(/answer the question/i);
  expect(screen.getByRole('textbox', { name: 'Second supporting idea' })).toHaveAccessibleDescription(/different reason/i);
  expect(screen.getByText('Up to 120 words')).toBeVisible();
  expect(screen.queryByText(/250 words/)).not.toBeInTheDocument();
});

test('timed and mock desks do not expose the practice guide', () => {
  saveState.mode = 'timed';
  const view = render(<WritingDeskPage />);
  expect(screen.queryByText('Plan this response')).not.toBeInTheDocument();
  saveState.mode = 'full';
  saveState.extra = { activePlanId: 'mock', plans: [{ id: 'mock', kind: 'writing-mock', status: 'in_progress' }] };
  view.rerender(<WritingDeskPage />);
  expect(screen.queryByText('Plan this response')).not.toBeInTheDocument();
});

test('a legacy chart outline asks for trends and comparisons', () => {
  saveState.type = '1';
  saveState.mode = 'outline';
  render(<WritingDeskPage />);
  expect(screen.getByRole('heading', { name: 'Task 1 outline' })).toBeVisible();
  expect(screen.getByRole('textbox', { name: 'Overall picture' })).toHaveAccessibleDescription(/main trend/i);
  expect(screen.queryByText(/150 words/)).not.toBeInTheDocument();
});

test.each([['Map', 'Directions', 'First area'], ['Process', 'Sequence', 'First phase'], ['Life cycle', 'Repetition', 'First phase']])(
  '%s adapts the outline and the full response checks', (format, label, first) => {
    saveState.type = '1';
    saveState.format = format;
    const view = render(<WritingDeskPage />);
    expect(screen.getByRole('checkbox', { name: label })).toBeVisible();
    expect(screen.queryByText('Units')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Writing answer' }), { target: { value: 'Full response' } });
    fireEvent.click(screen.getByTestId('writing-finished'));
    expect(toast).toHaveBeenCalledWith('Complete the four checks before saving.');
    saveState.mode = 'outline';
    view.rerender(<WritingDeskPage />);
    expect(screen.getByRole('textbox', { name: first })).toBeVisible();
    expect(screen.queryByText(/group the figures/i)).not.toBeInTheDocument();
  },
);

const task2Correction = {
  sessions: [{ id: 's-task2', questionId: 'q-housing', skill: 'writing' as const, type: '2', essay: 'Housing essay.', words: 2, date: '2026-10-03T09:00:00.000Z' }],
  errors: [{ id: 'e1', code: 'TR-DEVELOP', text: 'Develop each reason with a clearer cause and result.', sourceSessionId: 's-task2', nextReviewAt: '2020-01-01T00:00:00.000Z' }],
};

test('a Task 1 desk does not show a correction from a Task 2 essay', () => {
  saveState.type = '1';
  saveState.extra = task2Correction;
  render(<WritingDeskPage />);
  expect(screen.queryByText(/Recheck your revision/)).not.toBeInTheDocument();
});

test('an unrelated Task 2 desk does not borrow a due correction', () => {
  saveState.extra = task2Correction;
  render(<WritingDeskPage />);
  expect(document.querySelector('.correction-note')).toBeNull();
});

test('only a rewrite targeting the original error on this question gets a reminder', () => {
  saveState.extra = { ...task2Correction, sessions: [{ ...task2Correction.sessions[0], questionId: '1' }],
    drafts: { '1': { parentSessionId: 's-task2', targetErrorIds: ['e1'] } } };
  render(<WritingDeskPage />);
  expect(screen.getByText(/Recheck your revision/)).toHaveTextContent('TR-DEVELOP · Develop each reason with a clearer cause and result.');
});

test('earlier attempts label their attempt number', () => {
  saveState.extra = { sessions: [
    { id: 'a1', questionId: '1', skill: 'writing' as const, type: '2', essay: 'First.', words: 146, date: '2026-10-01T09:00:00.000Z' },
    { id: 'a2', questionId: '1', skill: 'writing' as const, type: '2', essay: 'Second.', words: 1, date: '2026-10-02T09:00:00.000Z', attemptKind: 'rewrite' },
  ] };
  render(<WritingDeskPage />);
  expect(screen.getByText('Attempt 2 · 1 word · Rewrite')).toBeInTheDocument();
  expect(screen.getByText('Attempt 1 · 146 words · First draft')).toBeInTheDocument();
});

test('workspace tabs support arrow keys with one tab stop', async () => {
  render(<WritingDeskPage />);
  const user = userEvent.setup();
  const answer = screen.getByRole('tab', { name: 'Answer' });
  answer.focus();
  await user.keyboard('{ArrowLeft}');
  expect(screen.getByRole('tab', { name: 'Prompt' })).toHaveFocus();
  expect(screen.getByRole('tab', { name: 'Prompt' })).toHaveAttribute('aria-selected', 'true');
  expect(answer).toHaveAttribute('tabindex', '-1');
  await user.keyboard('{End}');
  expect(answer).toHaveFocus();
  expect(answer).toHaveAttribute('aria-selected', 'true');
});

test('the answer panel offers a collapsible task reference without losing the draft', async () => {
  const view = render(<WritingDeskPage />);
  const answerPanel = view.container.querySelector('#writing-answer')!;
  const reference = answerPanel.querySelector('details')!;
  expect(reference).not.toBeNull();
  expect(reference.open).toBe(false);
  fireEvent.change(screen.getByRole('textbox', { name: 'Writing answer' }), { target: { value: 'My argument.' } });
  await userEvent.click(screen.getByText('Task prompt', { selector: 'summary' }));
  expect(reference.open).toBe(true);
  expect(reference).toHaveTextContent('Discuss.');
  await userEvent.click(screen.getByText('Task prompt', { selector: 'summary' }));
  expect(screen.getByRole('textbox', { name: 'Writing answer' })).toHaveValue('My argument.');
});

test('changing accounts resets writing UI and pauses the previous timer', () => {
  vi.useFakeTimers();
  const view = render(<WritingDeskPage />);
  fireEvent.click(screen.getByRole('checkbox', {name:'Position'}));
  fireEvent.click(screen.getByRole('button', {name:'Start timer'}));
  act(() => vi.advanceTimersByTime(2000));
  saveState.owner = 'two'; view.rerender(<WritingDeskPage />);
  expect(view.container.querySelector('.timer')).toHaveTextContent('40:00');
  expect(screen.getByRole('checkbox', {name:'Position'})).not.toBeChecked();
  expect(screen.getByRole('button', {name:'Start timer'})).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(5000));
  expect(view.container.querySelector('.timer')).toHaveTextContent('40:00');
});

test('writing practice returns with checks, mobile panel, and a paused remaining timer', () => {
  vi.useFakeTimers();
  const first = render(<WritingDeskPage />);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Position' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }));
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  act(() => vi.advanceTimersByTime(3000));
  expect(first.container.querySelector('.timer')).toHaveTextContent('39:57');
  first.unmount();
  act(() => vi.advanceTimersByTime(60000));
  const returned = render(<WritingDeskPage />);
  expect(returned.container.querySelector('.timer')).toHaveTextContent('39:57');
  expect(screen.getByRole('button', { name: 'Start timer' })).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Position' })).toBeChecked();
  expect(screen.getByRole('tab', { name: 'Prompt' })).toHaveAttribute('aria-selected', 'true');
});

test('writing countdown keeps elapsed time while the answer and save status change', () => {
  vi.useFakeTimers();
  const view = render(<WritingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  for (let index = 0; index < 16; index += 1) {
    act(() => vi.advanceTimersByTime(250));
    saveState.status = index % 2 ? 'saving' : 'saved';
    fireEvent.change(screen.getByRole('textbox', { name: 'Writing answer' }), { target: { value: `Draft ${index}` } });
  }
  expect(view.container.querySelector('.timer')).toHaveTextContent('39:56');
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  act(() => vi.advanceTimersByTime(5000));
  expect(view.container.querySelector('.timer')).toHaveTextContent('39:56');
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  act(() => vi.advanceTimersByTime(1000));
  expect(view.container.querySelector('.timer')).toHaveTextContent('39:55');
});

test('writing countdown catches up after delayed ticks and completes only once', () => {
  vi.useFakeTimers();
  const view = render(<WritingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  vi.setSystemTime(Date.now() + 2400000);
  fireEvent(document, new Event('visibilitychange'));
  act(() => vi.advanceTimersByTime(1000));
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:00');
  expect(toast).toHaveBeenCalledExactlyOnceWith('Time is up. Check the answer.');
  act(() => vi.advanceTimersByTime(5000));
  expect(toast).toHaveBeenCalledTimes(1);
});

test('backgrounding pauses the writing clock until explicitly resumed', () => {
  vi.useFakeTimers();
  const view = render(<WritingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  act(() => vi.advanceTimersByTime(3000));
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  fireEvent(document, new Event('visibilitychange'));
  act(() => vi.advanceTimersByTime(60000));
  expect(view.container.querySelector('.timer')).toHaveTextContent('39:57');
  expect(screen.getByRole('button', { name: 'Start timer' })).toBeInTheDocument();
  vi.restoreAllMocks();
});

test('failed save status exposes the existing draft save action as a retry', async () => {
  saveState.status = 'failed';
  persistNow.mockResolvedValue(true);
  render(<WritingDeskPage />);
  expect(screen.getByRole('status')).toHaveTextContent('Draft could not be saved');
  await userEvent.click(screen.getByRole('button', { name: 'Retry save' }));
  expect(persistNow).toHaveBeenCalledWith(undefined, { collections: ['drafts'] });
  expect(toast).toHaveBeenCalledWith('Draft saved.');
});

test('undo and redo restore the plain text draft and discard a superseded redo branch', async () => {
  render(<WritingDeskPage />);
  const input = screen.getByRole('textbox', { name: 'Writing answer' });
  fireEvent.change(input, { target: { value: 'First draft' } });
  fireEvent.change(input, { target: { value: 'Second draft' } });
  await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(input).toHaveValue('First draft');
  await userEvent.click(screen.getByRole('button', { name: 'Redo' }));
  expect(input).toHaveValue('Second draft');
  fireEvent.keyDown(input, { key: 'z', ctrlKey: true });
  expect(input).toHaveValue('First draft');
  fireEvent.keyDown(input, { key: 'z', metaKey: true, shiftKey: true });
  expect(input).toHaveValue('Second draft');
  fireEvent.keyDown(input, { key: 'z', metaKey: true });
  fireEvent.change(input, { target: { value: 'Replacement draft' } });
  expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled();
});

test('focus mode is reversible and the panel width preference survives remounting', async () => {
  const view = render(<WritingDeskPage />);
  await userEvent.click(screen.getByRole('button', { name: 'Enter focus mode' }));
  expect(view.container.querySelector('.focus-workspace')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Exit focus mode' }));
  expect(view.container.querySelector('.focus-workspace')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Enter focus mode' }));
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(view.container.querySelector('.focus-workspace')).not.toBeInTheDocument();
  const layout = screen.getByRole('button', { name: 'Wider prompt' });
  expect(layout).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(layout);
  expect(layout).toHaveAttribute('aria-pressed', 'true');
  expect(localStorage.getItem('fieldbook.writingSplit')).toBe('50');
  expect(persistNow).not.toHaveBeenCalled();
  view.unmount();
  render(<WritingDeskPage />);
  const restored = screen.getByRole('button', { name: 'Wider prompt' });
  expect(restored).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(restored);
  expect(restored).toHaveAttribute('aria-pressed', 'false');
});

test('changing prompt width before or after typing never schedules another draft save', async () => {
  const user = userEvent.setup();
  render(<WritingDeskPage />);
  const layout = screen.getByRole('button', { name: 'Wider prompt' });
  const answer = screen.getByRole('textbox', { name: 'Writing answer' });
  layout.focus();
  await user.keyboard('[Space]');
  expect(layout).toHaveAttribute('aria-pressed', 'true');
  expect(setWritingDraft).not.toHaveBeenCalled();
  expect(scheduleDraftPersist).not.toHaveBeenCalled();
  fireEvent.change(answer, { target: { value: 'Only this edit should save.' } });
  await user.click(layout);
  expect(layout).toHaveAttribute('aria-pressed', 'false');
  expect(answer).toHaveValue('Only this edit should save.');
  expect(setWritingDraft).toHaveBeenCalledTimes(1);
  expect(scheduleDraftPersist).toHaveBeenCalledTimes(1);
  expect(persistNow).not.toHaveBeenCalled();
});

test('Save draft toasts only after the account write succeeds', async () => {
  persistNow.mockResolvedValue(false);
  render(<WritingDeskPage />);
  await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(toast).not.toHaveBeenCalledWith('Draft saved.');
  persistNow.mockResolvedValue(true);
  await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(toast).toHaveBeenCalledWith('Draft saved.');
});

test('Task 1 checklist stays reachable inside the answer pane for mobile answer mode', () => {
  saveState.type = '1';
  saveState.mode = 'full';
  const { container } = render(<WritingDeskPage />);
  const answerPane = container.querySelector('#writing-answer');
  expect(answerPane).not.toBeNull();
  for (const label of ['Series', 'Units', 'Time', 'Overview']) {
    const checkbox = screen.getByLabelText(label);
    expect(answerPane).toContainElement(checkbox);
  }
});

test('IME composition Escape does not exit writing focus mode', async () => {
  const view = render(<WritingDeskPage />);
  await userEvent.click(screen.getByRole('button', { name: 'Enter focus mode' }));
  expect(view.container.querySelector('.focus-workspace')).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
  expect(view.container.querySelector('.focus-workspace')).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'Escape', keyCode: 229 });
  expect(view.container.querySelector('.focus-workspace')).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(view.container.querySelector('.focus-workspace')).not.toBeInTheDocument();
});

test('writing prompt and answer panels expose tabpanel role and labelledby ids', () => {
  const { container } = render(<WritingDeskPage />);
  const promptPanel = container.querySelector('#writing-prompt');
  const answerPanel = container.querySelector('#writing-answer');
  expect(promptPanel).toHaveAttribute('role', 'tabpanel');
  expect(promptPanel).toHaveAttribute('aria-labelledby', 'writing-tab-prompt');
  expect(answerPanel).toHaveAttribute('role', 'tabpanel');
  expect(answerPanel).toHaveAttribute('aria-labelledby', 'writing-tab-answer');
});

test('draft history coalesces rapid single-char typing, breaks at whitespace, and preserves selection on undo/redo', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] });
  render(<WritingDeskPage />);
  const input = screen.getByRole('textbox', { name: 'Writing answer' }) as HTMLTextAreaElement;

  const typeStep = (value: string, start: number, end = start) => {
    fireEvent.change(input, { target: { value, selectionStart: start, selectionEnd: end } });
    input.setSelectionRange(start, end);
  };

  // Rapid single-char word "hi" within 500ms coalesces into one entry
  typeStep('h', 1);
  act(() => vi.advanceTimersByTime(100));
  typeStep('hi', 2);
  // Whitespace boundary breaks coalescing before "there"
  act(() => vi.advanceTimersByTime(100));
  typeStep('hi ', 3);
  act(() => vi.advanceTimersByTime(100));
  typeStep('hi t', 4);
  act(() => vi.advanceTimersByTime(100));
  typeStep('hi th', 5);

  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  act(() => vi.advanceTimersByTime(50));
  expect(input.value).toBe('hi ');
  expect(input.selectionStart).toBe(3);
  expect(input.selectionEnd).toBe(3);

  fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
  act(() => vi.advanceTimersByTime(50));
  expect(input.value).toBe('hi th');
  expect(input.selectionStart).toBe(5);
  expect(input.selectionEnd).toBe(5);

  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  act(() => vi.advanceTimersByTime(50));
  expect(input.value).toBe('');
});

test('focus mode marks external shell chrome inert, keeps toast accessible, traps Tab, and restores focus on Escape', () => {
  const { container } = render(
    <>
      <a className="skip-link" href="#workspace-content">Skip</a>
      <aside className="rail"><button type="button">Rail action</button></aside>
      <main className="main" id="workspace-content">
        <header className="top"><button type="button">Top action</button></header>
        <WritingDeskPage />
      </main>
      <nav className="mobile-navigation"><button type="button">Mobile action</button></nav>
      <div id="toast" role="status">Saved</div>
    </>,
  );

  const focusBtn = screen.getByRole('button', { name: 'Enter focus mode' });
  focusBtn.focus();
  fireEvent.click(focusBtn);

  const rail = container.querySelector('aside.rail') as HTMLElement;
  const top = container.querySelector('.main > .top') as HTMLElement;
  const mobileNav = container.querySelector('.mobile-navigation') as HTMLElement;
  const skipLink = container.querySelector('.skip-link') as HTMLElement;
  const toastEl = container.querySelector('#toast') as HTMLElement;

  for (const el of [rail, top, mobileNav, skipLink]) {
    expect(el.hasAttribute('inert')).toBe(true);
  }
  expect(toastEl.hasAttribute('inert')).toBe(false);

  const focusWorkspace = container.querySelector('.focus-workspace') as HTMLElement;
  const focusables = [...focusWorkspace.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], textarea:not(:disabled), input:not(:disabled), summary, [tabindex]:not([tabindex="-1"])')];
  expect(focusables.length).toBeGreaterThan(1);
  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  last.focus();
  fireEvent.keyDown(document, { key: 'Tab' });
  expect(first).toHaveFocus();

  first.focus();
  fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
  expect(last).toHaveFocus();

  fireEvent.keyDown(window, { key: 'Escape' });
  for (const el of [rail, top, mobileNav, skipLink]) {
    expect(el.hasAttribute('inert')).toBe(false);
  }
  expect(screen.getByRole('button', { name: 'Enter focus mode' })).toHaveFocus();
});

test('departure guard activates when timer is running or draft save failed, and stays inactive during normal autosave', async () => {
  saveState.extra = {
    sessions: [
      { id: 's1', questionId: '1', skill: 'writing', type: '2', essay: 'Attempt.', words: 1, date: '2026-10-01T09:00:00.000Z', assessmentId: 'a1' },
    ],
  };
  saveState.status = 'saving';
  const view = render(
    <>
      <a href="/review">Go review</a>
      <WritingDeskPage />
    </>,
  );

  // Normal 'saving' autosave must NOT block beforeunload or link navigation
  const savingUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(savingUnload);
  expect(savingUnload.defaultPrevented).toBe(false);

  const link = screen.getByRole('link', { name: 'Go review' });
  const savingLinkClick = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  link.dispatchEvent(savingLinkClick);
  expect(savingLinkClick.defaultPrevented).toBe(false);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  // Failed draft save activates guard
  saveState.status = 'failed';
  view.rerender(
    <>
      <a href="/review">Go review</a>
      <WritingDeskPage />
    </>,
  );
  const failedUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(failedUnload);
  expect(failedUnload.defaultPrevented).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(startTargetedPractice).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  // Running timer hides history and guards navigation.
  saveState.status = 'saved';
  view.rerender(
    <>
      <a href="/review">Go review</a>
      <WritingDeskPage />
    </>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));

  const runningUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(runningUnload);
  expect(runningUnload.defaultPrevented).toBe(true);

  const proceed = vi.fn();
  const navEvent = new CustomEvent('fieldbook:before-navigate', { cancelable: true, detail: { proceed } });
  document.dispatchEvent(navEvent);
  expect(navEvent.defaultPrevented).toBe(true);
  expect(proceed).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(proceed).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: /Another question/ }));
  expect(chooseQuestion).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Score' })).toBeNull();

  const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
  act(() => {
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(backSpy).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  saveState.status = 'failed';
  view.rerender(<WritingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Score' }));
  expect(navigate).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: /Leave/i }));
  expect(flushDraftPersist).toHaveBeenCalled();
  expect(navigate).toHaveBeenCalledWith('/review/a1');
});

test('Task 1 chart renders explicit Download chart button without any auto-download timer', async () => {
  saveState.type = '1';
  saveState.image = 'question-assets/line-chart.png';
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render(<WritingDeskPage />);

  const img = screen.getByAltText('Task chart');
  fireEvent.load(img);
  expect(clickSpy).not.toHaveBeenCalled();

  const downloadControl =
    screen.queryByRole('button', { name: /Download chart/i }) ||
    (await screen.findByRole('link', { name: /Download chart/i }));
  if (downloadControl.tagName === 'A') {
    expect(downloadControl).toHaveAttribute('download');
  } else {
    await userEvent.setup().click(downloadControl);
    expect(clickSpy).toHaveBeenCalledOnce();
  }
});

test('missing checklist items highlight and focus the first unchecked box on Finish practice, and clear when ticked or mode changes', async () => {
  saveState.type = '2';
  saveState.mode = 'full';
  const view = render(<WritingDeskPage />);
  const fieldset = view.container.querySelector('fieldset.desk-check');
  expect(fieldset).not.toBeNull();
  expect(within(fieldset as HTMLElement).getByText('Pre-finish self-check (required)')).toBeInTheDocument();

  fireEvent.change(screen.getByRole('textbox', { name: 'Writing answer' }), { target: { value: 'A complete essay body.' } });
  await userEvent.click(screen.getByTestId('writing-finished'));

  expect(fieldset).toHaveClass('has-missing');
  expect(toast).toHaveBeenCalledWith('Tick the question, position, and two-paragraph checks before saving.');
  const questionCheck = screen.getByRole('checkbox', { name: 'Question' });
  expect(questionCheck).toHaveFocus();
  expect(questionCheck.closest('label')).toHaveClass('is-missing');

  await userEvent.click(questionCheck);
  expect(questionCheck.closest('label')).not.toHaveClass('is-missing');
  expect(fieldset).toHaveClass('has-missing');

  await userEvent.click(screen.getByRole('checkbox', { name: 'Position' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Two paragraphs' }));
  expect(fieldset).not.toHaveClass('has-missing');

  saveState.mode = 'outline';
  view.rerender(<WritingDeskPage />);
  saveState.mode = 'full';
  view.rerender(<WritingDeskPage />);
  expect(view.container.querySelector('fieldset.desk-check')).not.toHaveClass('has-missing');
});

test('Reset writing timer skips confirmation at default and confirms when running or elapsed', async () => {
  vi.useFakeTimers();
  const view = render(<WritingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Reset timer' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  act(() => vi.advanceTimersByTime(3000));
  expect(view.container.querySelector('.timer')).toHaveTextContent('39:57');
  vi.useRealTimers();

  fireEvent.click(screen.getByRole('button', { name: 'Reset timer' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Reset writing timer?');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(view.container.querySelector('.timer')).toHaveTextContent('39:57');

  fireEvent.click(screen.getByRole('button', { name: 'Reset timer' }));
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Reset timer' }));
  expect(view.container.querySelector('.timer')).toHaveTextContent('40:00');
  expect(screen.getByRole('button', { name: 'Start timer' })).toBeInTheDocument();
});
