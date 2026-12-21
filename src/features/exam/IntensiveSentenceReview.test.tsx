import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { IntensiveSentenceReview } from './IntensiveSentenceReview';
import type { IntensiveSession } from '../../domain/exam/types';

type MockIntensiveAudioProps = {
  onReplay?: () => void;
  onSentenceEnd?: () => void;
  onPlaybackInvalidated: () => void;
  onRetrySource: () => void;
};

const mocks = vi.hoisted(() => ({
  props: null as unknown as MockIntensiveAudioProps,
  recovery: new Map<string, unknown>(),
}));
vi.mock('./IntensiveAudio', () => ({ IntensiveAudio: (props: MockIntensiveAudioProps) => { mocks.props = props; return <><button onClick={props.onReplay}>Play test audio</button><button onClick={props.onSentenceEnd}>Finish test audio</button></>; } }));
vi.mock('../../components/SessionAudioPlayer', () => ({ SessionAudioPlayer: () => <p>Saved shadowing</p> }));
vi.mock('../../storage/examRecovery', () => ({ readExamRecovery: (owner: string, key: string) => mocks.recovery.get(owner + key), writeExamRecovery: (owner: string, key: string, value: unknown) => mocks.recovery.set(owner + key, structuredClone(value)), clearExamRecovery: (owner: string, key: string) => mocks.recovery.delete(owner + key) }));
const session = { id: 'old', sectionId: 'part', sentenceId: 's1', completedAt: '2020-01-01', nextReviewAt: '2020-01-02', selfRating: 4, transcriptInput: 'My previous dictation', shadowingAudioId: 'old-audio' } as IntensiveSession;
function open(overrides: Record<string, unknown> = {}) {
  const onSave = vi.fn().mockResolvedValue(true);
  const onRestart = vi.fn();
  const view = render(<MemoryRouter><IntensiveSentenceReview owner="one" session={session} sentence={{ id: 's1', text: 'The train leaves at nine.', start: 0, end: 3, alignment: 'source' }} audioUrl="/audio.mp3" audioError="" onRetryAudio={vi.fn()} onSave={onSave} onReviewEnabledChange={vi.fn().mockResolvedValue(true)} onRestart={onRestart} {...overrides} /></MemoryRouter>);
  return { ...view, onSave, onRestart };
}
afterEach(() => { cleanup(); mocks.recovery.clear(); vi.restoreAllMocks(); });

test('future practice is complete and explains where the scheduled review will appear', () => {
  open({ session: { ...session, nextReviewAt: '2099-01-01' } });
  expect(screen.getByRole('heading', { name: 'Practice complete' })).toBeInTheDocument();
  expect(screen.getByText(/will appear in Listening.*Review when/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Start listening review' })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open listening review' })).toHaveAttribute('href', '/listening/review');
});

test('a due sentence prioritizes starting review and labels its past date accurately', () => {
  const { container } = open({ onNext: vi.fn() });
  const start = screen.getByRole('button', { name: 'Start listening review' });
  const next = screen.getByRole('button', { name: 'Continue to next sentence' });
  expect(container.querySelectorAll('.btn.primary')).toHaveLength(1);
  expect(start).toHaveClass('primary');
  expect(start.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText(/Review due:/)).toHaveTextContent('2 Jan 2020');
  expect(screen.queryByText(/Next review:/)).not.toBeInTheDocument();
  expect(start.compareDocumentPosition(screen.getByText('How sentence reviews are scheduled')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('a future review keeps continuing practice as the sole primary action', () => {
  const { container } = open({ session: { ...session, nextReviewAt: '2099-01-01' }, onNext: vi.fn() });
  expect(container.querySelectorAll('.btn.primary')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Continue to next sentence' })).toHaveClass('primary');
  expect(screen.getByRole('button', { name: 'Review now' })).not.toHaveClass('primary');
  expect(screen.getByText(/Next review:/)).toHaveTextContent('1 Jan 2099');
});

test('due review is opt-in, hides prior answers and requires a complete blind playback before rating', async () => {
  const { onSave } = open(); const user = userEvent.setup();
  expect(screen.getByRole('heading', { name: 'Listening review due' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(onSave).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Start listening review' }));
  expect(screen.queryByText('My previous dictation')).not.toBeInTheDocument();
  expect(screen.queryByText('The train leaves at nine.')).not.toBeInTheDocument();
  const finish = screen.getByRole('button', { name: 'Save review and schedule next' });
  expect(finish).toBeDisabled(); expect(screen.getByLabelText('How much did you understand?')).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Finish test audio' })); expect(finish).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Play test audio' }));
  act(() => mocks.props.onPlaybackInvalidated());
  await user.click(screen.getByRole('button', { name: 'Finish test audio' })); expect(finish).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Play test audio' }));
  await user.click(screen.getByRole('button', { name: 'Finish test audio' }));
  expect(screen.getByLabelText('How much did you understand?')).toBeEnabled();
  await user.click(screen.getByRole('button', { name: 'Show transcript' }));
  const transcript=screen.getByText('The train leaves at nine.');
  expect(transcript).toBeVisible();
  const toggle=screen.getByRole('button',{name:'Hide transcript'});
  expect(toggle).toHaveAttribute('aria-expanded','true');
  expect(toggle).toHaveAttribute('aria-controls',transcript.id);
  await user.click(toggle);
  expect(transcript).not.toBeVisible();
  expect(screen.getByRole('button',{name:'Show transcript'})).toHaveAttribute('aria-expanded','false');
  await user.click(screen.getByText('Need more practice?'));
  await user.click(screen.getByRole('button', { name: 'Practise dictation and shadowing again' }));
  expect(onSave).not.toHaveBeenCalled();
});

test('a failed save survives reopening and retries the same review instead of creating another cycle', async () => {
  const onSave = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const user = userEvent.setup(); const view = open({ onSave });
  await user.click(screen.getByRole('button', { name: 'Start listening review' }));
  await user.click(screen.getByRole('button', { name: 'Play test audio' }));
  await user.click(screen.getByRole('button', { name: 'Finish test audio' }));
  // The themed SelectField accepts the underlying native change contract.
  const { selectChoice } = await import('../../../tests/selectChoice');
  await selectChoice(screen.getByLabelText('How much did you understand?'), '4 · Mostly clear');
  await user.click(screen.getByRole('button', { name: 'Save review and schedule next' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('kept on this device');
  const candidate = structuredClone(onSave.mock.calls[0][0]);
  view.unmount(); open({ onSave });
  await user.click(screen.getByRole('button', { name: 'Retry saving review' }));
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  expect(onSave.mock.calls[1][0]).toEqual(candidate);
  expect(await screen.findByText('Review saved')).toBeInTheDocument();
  expect(mocks.recovery.size).toBe(0);
});

test('a successful save clears its retry draft even after leaving the page', async () => {
  let finish: (saved: boolean) => void = () => {};
  const onSave = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const user = userEvent.setup(); const view = open({ onSave });
  await user.click(screen.getByRole('button', { name: 'Start listening review' }));
  await user.click(screen.getByRole('button', { name: 'Play test audio' }));
  await user.click(screen.getByRole('button', { name: 'Finish test audio' }));
  const { selectChoice } = await import('../../../tests/selectChoice');
  await selectChoice(screen.getByLabelText('How much did you understand?'), '4 · Mostly clear');
  await user.click(screen.getByRole('button', { name: 'Save review and schedule next' }));
  view.unmount();
  await act(async () => finish(true));
  expect(mocks.recovery.size).toBe(0);
});

test('a correct legacy sentence hides its old automatic date and allows explicit inclusion', async () => {
  const onReviewEnabledChange = vi.fn().mockResolvedValue(false);
  open({ session: { ...session, dictationResult: 'correct' }, onReviewEnabledChange });
  expect(screen.getByText(/No listening review is scheduled/)).toBeInTheDocument();
  expect(screen.queryByText(/Next review:/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Start listening review' })).not.toBeInTheDocument();
  const choice = screen.getByRole('checkbox', { name: 'Include this sentence in listening review' });
  expect(choice).not.toBeChecked();
  await userEvent.click(choice);
  expect(onReviewEnabledChange).toHaveBeenCalledWith(true);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your review choice');
  expect(choice).not.toBeChecked();
});

test('the learner can finish a fully heard review without scheduling another one', async () => {
  const { onSave } = open(); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Start listening review' }));
  await user.click(screen.getByRole('button', { name: 'Play test audio' }));
  await user.click(screen.getByRole('button', { name: 'Finish test audio' }));
  const { selectChoice } = await import('../../../tests/selectChoice');
  await selectChoice(screen.getByLabelText('How much did you understand?'), '5 · Clear and fluent');
  await user.click(screen.getByRole('checkbox', { name: 'Schedule another listening review' }));
  expect(screen.queryByText(/Next review after saving/)).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Save review and finish' }));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ selfRating: 5, reviewEnabled: false }));
  expect(await screen.findByText('Review saved')).toBeInTheDocument();
});

test('a correct sentence can be reviewed on demand without opting into future reminders', async () => {
  const { onSave } = open({ session: { ...session, dictationResult: 'correct' } }); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Review now' }));
  expect(screen.getByRole('checkbox', { name: 'Schedule another listening review' })).not.toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Play test audio' }));
  await user.click(screen.getByRole('button', { name: 'Finish test audio' }));
  const { selectChoice } = await import('../../../tests/selectChoice');
  await selectChoice(screen.getByLabelText('How much did you understand?'), '5 · Clear and fluent');
  await user.click(screen.getByRole('button', { name: 'Save review and finish' }));
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ selfRating: 5, reviewEnabled: false }));
});

test('review player wires onRetrySource through to retry audio links', async () => {
  const onRetryAudio = vi.fn();
  open({ onRetryAudio });
  await userEvent.setup().click(screen.getByRole('button', { name: 'Start listening review' }));
  expect(mocks.props.onRetrySource).toBe(onRetryAudio);
  mocks.props.onRetrySource();
  expect(onRetryAudio).toHaveBeenCalledOnce();
});

test('schedule guidance explains FSRS expanding intervals without hardcoded 1-2-4-7 day rules and displays graduation', async () => {
  open();
  const rule = screen.getByText('How sentence reviews are scheduled').closest('details')!;
  await userEvent.setup().click(rule.querySelector('summary')!);
  expect(rule).toHaveTextContent(/FSRS|expanding intervals|spaced/i);
  expect(rule).not.toHaveTextContent('1–2 → 1 day, 3 → 2 days, 4 → 4 days, 5 → 7 days');

  cleanup();
  open({ session: { ...session, graduated: true, graduatedAt: '2026-11-20T00:00:00Z', nextReviewAt: undefined } });
  expect(screen.getByText(/graduated/i)).toBeInTheDocument();
});
