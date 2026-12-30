import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { emptyState } from '../../domain';
import type { StudyPlan } from '../../domain/plans';
import type { Attempt, Draft } from '../../domain/state';
import type { Story } from '../../domain/stories';
import { SpeakingDeskPage } from './SpeakingDeskPage';
import { navigateWithPracticeGuard } from '../../lib/practiceNavigation';
import { speakingPrompts } from '../../domain/speaking';

const { putAudio, setPendingAttempt, openModal, persistNow, writePendingAudio, readPendingAudio, deletePendingAudio, startTargetedPractice, desk } = vi.hoisted(() => ({
  putAudio: vi.fn(),
  setPendingAttempt: vi.fn(),
  openModal: vi.fn(),
  persistNow: vi.fn().mockResolvedValue(true),
  writePendingAudio: vi.fn().mockResolvedValue(true),
  readPendingAudio: vi.fn().mockResolvedValue(null),
  deletePendingAudio: vi.fn().mockResolvedValue(true),
  startTargetedPractice: vi.fn(),
  desk: {
    part: '1',
    mode: 'speak-blind',
    index: 0,
    owner: 'account-1',
    activePlanId: null as string | null,
    plans: [] as Array<Partial<StudyPlan>>,
    drafts: {} as Record<string, Partial<Draft>>,
    statuses: {} as Record<string, string>,
    sessions: [] as Array<Partial<Attempt>>,
    stories: [] as Array<Partial<Story>>,
    accent: 'uk' as 'uk' | 'us',
  },
}));
vi.mock('../../storage/audio', () => ({ putAudio }));
vi.mock('../../storage/pendingAudio', () => ({
  writePendingAudio, readPendingAudio, deletePendingAudio,
}));
vi.mock('../../storage/remote', () => ({ accountId: () => desk.owner }));
vi.mock('../../components/SessionAudioPlayer', () => ({ RecordingPlayer: ({ label }: { label: string }) => <div>{label === 'Unassociated earlier recording' ? 'Earlier recording player' : 'Decoded recording player'}</div> }));
vi.mock('../../context/FieldbookContext', () => ({
  useFieldbook: () => { const [index, setIndex] = useState(desk.index); const topic = desk.part === '2' || desk.part === '3'
    ? { id: 'speaking-2', title: 'A useful journey', part: 2, cueCard: 'Describe a journey.', bullets: ['Where'], part3: ['Why travel?', 'How does travel change people?'] }
    : { id: 'speaking-1', title: 'Your home', part: 1, questions: ['Where do you live?', 'What do you like about your home?'] };
  return ({
    state: { ...emptyState(), settings: { ...emptyState().settings, vocabulary: { accent: desk.accent } }, speakingTopics: [topic], stories: desk.stories, sessions: desk.sessions, vocabulary: [{ id: 'v1', term: 'resilient', meaning: 'Recovering quickly', tags: [], sources: [], senses: [{ id: 's1', definition: 'Recovering quickly', example: '', pos: 'adj' }] }], activePlanId: desk.activePlanId, plans: desk.plans },
    selectedTopic: topic,
    deskPart: desk.part, questionIndex: index, setQuestionIndex: (next: number) => { desk.index = next; setIndex(next); }, currentDeskMode: () => desk.mode,
    speakingDraft: (_topic: string, key?: string) => ({ transcript: '', notes: '', targetErrorIds: ['error-1'], ...desk.drafts[key || 'legacy'] }),
    draftSaveStatus: (_topic: string, key?: string) => desk.statuses[key || 'legacy'] || 'saved',
    setSpeakingDraft: (_topic: string, patch: Partial<Draft>) => { desk.drafts[patch.promptKey || 'legacy'] = { ...desk.drafts[patch.promptKey || 'legacy'], ...patch }; }, scheduleDraftPersist: vi.fn(), toast: vi.fn(),
    wordCount: (text: string) => text.trim().split(/\s+/).filter(Boolean).length,
    setPendingAttempt, openModal, persistNow, flushDraftPersist: vi.fn(), startTargetedPractice,
  }); },
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); readPendingAudio.mockResolvedValue(null); sessionStorage.clear(); vi.useRealTimers(); desk.part = '1'; desk.mode = 'speak-blind'; desk.index = 0; desk.activePlanId = null; desk.plans = []; desk.drafts = {}; desk.statuses = {}; desk.sessions = []; desk.stories = []; desk.accent = 'uk'; desk.owner = 'account-1'; });

test('the speaking footer shows all five scoped draft statuses and retry without leaking another prompt status', () => {
  const [first] = speakingPrompts({ title: 'Your home', questions: ['Where do you live?', 'What do you like about your home?'] }, '1');
  desk.drafts[first.promptKey] = { transcript: 'I live near the station.' };
  desk.statuses[first.promptKey] = 'unsaved';
  const view = render(<SpeakingDeskPage />);
  expect(view.container.querySelector('.editor-foot [role="status"]')).toHaveTextContent('Draft has unsaved changes.');
  desk.statuses[first.promptKey] = 'pending'; view.rerender(<SpeakingDeskPage />);
  expect(view.container.querySelector('.editor-foot [role="status"]')).toHaveTextContent('Waiting to save draft...');
  desk.statuses[first.promptKey] = 'saving'; view.rerender(<SpeakingDeskPage />);
  expect(view.container.querySelector('.editor-foot [role="status"]')).toHaveTextContent('Saving draft...');
  desk.statuses[first.promptKey] = 'failed'; view.rerender(<SpeakingDeskPage />);
  expect(view.container.querySelector('.editor-foot [role="status"]')).toHaveTextContent('Draft could not be saved.');
  expect(screen.getByRole('button', { name: 'Retry save' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '2. What do you like about your home?' }));
  expect(view.container.querySelector('.editor-foot [role="status"]')).toHaveTextContent('Autosave enabled.');
  fireEvent.click(screen.getByRole('button', { name: '1. Where do you live?' }));
  expect(view.container.querySelector('.editor-foot [role="status"]')).toHaveTextContent('Draft could not be saved.');
  desk.statuses[first.promptKey] = 'saved'; view.rerender(<SpeakingDeskPage />);
  expect(view.container.querySelector('.editor-foot [role="status"]')).toHaveTextContent('Draft saved.');
  expect(screen.getByRole('button', { name: 'Save draft' })).toBeInTheDocument();
});

test('switching speaking prompts isolates transcript and recording and restores each response', async () => {
  const firstPrompt = speakingPrompts({ title: 'Your home', questions: ['Where do you live?', 'What do you like about your home?'] }, '1')[0];
  readPendingAudio.mockImplementation(async (_owner, _topic, _part, key) => key === firstPrompt.promptKey ? new Blob(['first recording']) : null);
  URL.createObjectURL = vi.fn(() => 'blob:first'); URL.revokeObjectURL = vi.fn();
  const view = render(<SpeakingDeskPage />);
  await screen.findByText('Decoded recording player');
  fireEvent.change(screen.getByRole('textbox', { name: 'Speaking transcript' }), { target: { value: 'First response' } });
  fireEvent.click(screen.getByRole('button', { name: '2. What do you like about your home?' }));
  expect(desk.index).toBe(1);
  expect(Object.values(desk.drafts).map((draft) => [draft.promptKey, draft.transcript])).toEqual([[firstPrompt.promptKey, 'First response']]);
  view.rerender(<SpeakingDeskPage />);
  expect(screen.getByRole('button', { name: '2. What do you like about your home?' })).toHaveAttribute('aria-pressed', 'true');
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Speaking transcript' })).toHaveValue(''));
  expect(screen.queryByText('Decoded recording player')).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Speaking transcript' }), { target: { value: 'Second response' } });
  fireEvent.click(screen.getByRole('button', { name: '1. Where do you live?' })); view.rerender(<SpeakingDeskPage />);
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Speaking transcript' })).toHaveValue('First response'));
  expect(await screen.findByText('Decoded recording player')).toBeInTheDocument();
});

test('saving a speaking draft excludes unrelated account collections', async () => {
  render(<SpeakingDeskPage />);
  await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(persistNow).toHaveBeenCalledWith(undefined, { collections: ['drafts'] });
});

test('a permission result after switching prompts releases its stream and cannot record the new prompt', async () => {
  let release!: (value: unknown) => void;
  const stop = vi.fn(); const start = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => new Promise(resolve => { release = resolve; }) } });
  vi.stubGlobal('MediaRecorder', class { start = start; });
  render(<SpeakingDeskPage />);
  await userEvent.click(screen.getByRole('button', { name: 'Record' }));
  await userEvent.click(screen.getByRole('button', { name: '2. What do you like about your home?' }));
  await act(async () => { release({ getTracks: () => [{ stop }] }); });
  expect(stop).toHaveBeenCalledOnce(); expect(start).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Record' })).toBeEnabled();
});

test('account changes isolate transcript, timer and delayed uploads', async () => {
  readPendingAudio.mockImplementation(async owner => owner === 'account-1' ? new Blob(['owner-one']) : null);
  URL.createObjectURL = vi.fn(() => 'blob:owner-one'); URL.revokeObjectURL = vi.fn();
  let release!: () => void; putAudio.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  const view = render(<SpeakingDeskPage />);
  await screen.findByText('Decoded recording player');
  fireEvent.change(screen.getByRole('textbox', { name: 'Speaking transcript' }), { target: { value: 'Owner one response' } });
  await userEvent.click(screen.getByRole('button', { name: 'Finish practice' }));
  await waitFor(() => expect(putAudio).toHaveBeenCalled());
  desk.owner = 'account-2'; desk.drafts = {};
  view.rerender(<SpeakingDeskPage />);
  await act(async () => { release(); });
  expect(screen.getByRole('textbox', { name: 'Speaking transcript' })).toHaveValue('');
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:30');
  expect(screen.queryByText('Decoded recording player')).toBeNull();
  expect(setPendingAttempt).not.toHaveBeenCalled(); expect(openModal).not.toHaveBeenCalled();
});

test('legacy topic text and recording require explicit association and survive it', async () => {
  desk.drafts.legacy = { transcript: 'Earlier topic response', notes: 'Earlier notes' };
  readPendingAudio.mockImplementation(async (_owner, _topic, _part, key) => key ? null : new Blob(['legacy audio']));
  URL.createObjectURL = vi.fn(() => 'blob:legacy'); URL.revokeObjectURL = vi.fn();
  render(<SpeakingDeskPage />);
  await screen.findByText('Earlier recording player');
  expect(screen.getByRole('textbox', { name: 'Speaking transcript' })).toHaveValue('');
  expect(screen.queryByText('Decoded recording player')).toBeNull();
  fireEvent.click(screen.getByText('Unassociated earlier response'));
  await userEvent.click(screen.getByRole('button', { name: 'Associate with current question' }));
  await userEvent.click(screen.getByRole('button', { name: 'Associate response' }));
  expect(screen.getByRole('textbox', { name: 'Speaking transcript' })).toHaveValue('Earlier topic response');
  expect(screen.getByText('Decoded recording player')).toBeInTheDocument();
  expect(desk.drafts.legacy.transcript).toBe('Earlier topic response');
  expect(deletePendingAudio).not.toHaveBeenCalled();
});

test('speaking workspace tabs support Home and arrow-key selection', async () => {
  render(<SpeakingDeskPage />); const user = userEvent.setup();
  screen.getByRole('tab', { name: 'Practice' }).focus();
  await user.keyboard('{Home}');
  expect(screen.getByRole('tab', { name: 'Prompt' })).toHaveFocus();
  expect(screen.getByRole('tab', { name: 'Prompt' })).toHaveAttribute('aria-selected', 'true');
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('tab', { name: 'Practice' })).toHaveFocus();
});

test('speaking practice returns with a paused timer and phase without starting a recording', () => {
  vi.useFakeTimers();
  const first = render(<SpeakingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  act(() => vi.advanceTimersByTime(4000));
  expect(first.container.querySelector('.timer')).toHaveTextContent('0:26');
  first.unmount();
  act(() => vi.advanceTimersByTime(60000));
  const returned = render(<SpeakingDeskPage />);
  expect(returned.container.querySelector('.timer')).toHaveTextContent('0:26');
  expect(screen.getByRole('button', { name: 'Start timer' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Record' })).toBeInTheDocument();
  expect(returned.container.querySelector('[aria-current="step"]')).toHaveTextContent('Answer');
});

test('speaking countdown keeps elapsed time while editing the transcript', () => {
  vi.useFakeTimers();
  const view = render(<SpeakingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  for (let index = 0; index < 16; index += 1) {
    act(() => vi.advanceTimersByTime(250));
    fireEvent.change(screen.getByRole('textbox', { name: 'Speaking transcript' }), { target: { value: `Answer ${index}` } });
  }
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:26');
});

test('changing a speaking question preserves the previous question remaining time', () => {
  vi.useFakeTimers();
  const view = render(<SpeakingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  act(() => vi.advanceTimersByTime(4000));
  fireEvent.click(screen.getByRole('button', { name: '2. What do you like about your home?' }));
  view.rerender(<SpeakingDeskPage />);
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:30');
  fireEvent.click(screen.getByRole('button', { name: '1. Where do you live?' }));
  view.rerender(<SpeakingDeskPage />);
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:26');
  expect(screen.getByRole('button', { name: 'Start timer' })).toBeInTheDocument();
});

test('mobile speaking returns to its selected panel and Part 2 notes collapse on answering', () => {
  desk.part = '2'; desk.mode = 'speak-notes';
  const view = render(<SpeakingDeskPage />);
  expect(screen.getByRole('tab', { name: 'Practice' })).toHaveAttribute('aria-selected', 'true');
  const preparation = screen.getByText('One-minute notes').closest('details')!;
  expect(preparation).toHaveAttribute('open');
  fireEvent.click(screen.getByRole('button', { name: 'Start answer' }));
  expect(preparation).not.toHaveAttribute('open');
  fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }));
  view.unmount();
  render(<SpeakingDeskPage />);
  expect(screen.getByRole('tab', { name: 'Prompt' })).toHaveAttribute('aria-selected', 'true');
});

test('preparation countdown continues through notes editing and moves to the answer once', () => {
  vi.useFakeTimers(); desk.part = '2'; desk.mode = 'speak-notes';
  const view = render(<SpeakingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Start notes' }));
  for (let index = 0; index < 16; index += 1) {
    act(() => vi.advanceTimersByTime(250));
    fireEvent.change(screen.getByRole('textbox', { name: 'Preparation notes' }), { target: { value: `Note ${index}` } });
  }
  expect(view.container.querySelector('.preparation-notes .timer')).toHaveTextContent('0:56');
  act(() => vi.advanceTimersByTime(56000));
  expect(view.container.querySelector('[aria-current="step"]')).toHaveTextContent('Answer');
  expect(screen.getByRole('button', { name: 'Start timer' })).toBeInTheDocument();
});

test('backgrounding freezes speaking time and keeps the stopped recording recoverable', async () => {
  vi.useFakeTimers();
  const stopTracks = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTracks }] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive'; mimeType = 'audio/webm';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['answer'], { type: 'audio/webm' }) }); this.onstop?.(); }
  });
  URL.createObjectURL = vi.fn(() => 'blob:answer'); URL.revokeObjectURL = vi.fn();
  const view = render(<SpeakingDeskPage />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record' })); });
  act(() => vi.advanceTimersByTime(3000));
  const before = view.container.querySelector('.timer')!.textContent;
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await act(async () => { fireEvent(document, new Event('visibilitychange')); });
  act(() => vi.advanceTimersByTime(60000));
  expect(view.container.querySelector('.timer')!.textContent).toBe(before);
  expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
  expect(screen.getByText('Decoded recording player')).toBeInTheDocument();
  expect(writePendingAudio).toHaveBeenCalledWith('account-1', 'speaking-1', '1', expect.any(Blob), expect.any(String));
  visibility.mockRestore();
});

test('recording restarts an exhausted answer timer and expires into recoverable playback', async () => {
  vi.useFakeTimers();
  const stopTracks = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTracks }] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive'; mimeType = 'audio/webm';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['answer'], { type: 'audio/webm' }) }); this.onstop?.(); }
  });
  URL.createObjectURL = vi.fn(() => 'blob:answer'); URL.revokeObjectURL = vi.fn();
  const view = render(<SpeakingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  act(() => vi.advanceTimersByTime(30000));
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:00');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record' })); });
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:30');
  expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
  await act(async () => { vi.advanceTimersByTime(30000); });
  expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
  expect(screen.getByText('Decoded recording player')).toBeInTheDocument();
  expect(view.container.querySelector('[aria-current="step"]')).toHaveTextContent('Review');
  expect(stopTracks).toHaveBeenCalledTimes(1);
  expect(writePendingAudio).toHaveBeenCalledWith('account-1', 'speaking-1', '1', expect.any(Blob), expect.any(String));
});

test('button-driven module departure protects a pending recording and allows a confirmed departure', async () => {
  readPendingAudio.mockResolvedValue(new Blob(['pending actual audio'], { type: 'audio/webm' }));
  URL.createObjectURL = vi.fn(() => 'blob:pending'); URL.revokeObjectURL = vi.fn();
  await act(async () => { render(<SpeakingDeskPage />); });
  expect(screen.getByText('Decoded recording player')).toBeInTheDocument();
  const proceed = vi.fn();
  act(() => { expect(navigateWithPracticeGuard('/vocabulary', proceed)).toBe(false); });
  expect(proceed).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(proceed).not.toHaveBeenCalled();
  act(() => { expect(navigateWithPracticeGuard('/vocabulary', proceed)).toBe(false); });
  await userEvent.click(screen.getByRole('button', { name: 'Leave practice' }));
  await waitFor(() => expect(proceed).toHaveBeenCalledOnce());
});

test('a microphone permission result arriving after departure stops its stream without recording', async () => {
  let resolveStream: (value: unknown) => void = () => {};
  const stop = vi.fn(); const start = vi.fn();
  vi.stubGlobal('navigator', {mediaDevices:{getUserMedia: () => new Promise(resolve => {resolveStream = resolve;})}});
  vi.stubGlobal('MediaRecorder', class { start = start; });
  const view = render(<SpeakingDeskPage />);
  await userEvent.click(screen.getByRole('button', {name:'Record'}));
  view.unmount();
  await act(async () => {resolveStream({getTracks: () => [{stop}]});});
  expect(stop).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
});

test('an upload finishing after departure cannot open a save dialog in another page', async () => {
  readPendingAudio.mockResolvedValue(new Blob(['pending actual audio'], {type:'audio/webm'}));
  URL.createObjectURL = vi.fn(() => 'blob:pending'); URL.revokeObjectURL = vi.fn();
  let resolveUpload: () => void = () => {};
  putAudio.mockImplementationOnce(() => new Promise<void>(resolve => {resolveUpload = resolve;}));
  const view = render(<SpeakingDeskPage />);
  await screen.findByText('Decoded recording player');
  fireEvent.change(screen.getByRole('textbox', {name:'Speaking transcript'}), {target:{value:'My answer.'}});
  await userEvent.click(screen.getByRole('button', {name:'Finish practice'}));
  await waitFor(() => expect(putAudio).toHaveBeenCalled());
  view.unmount();
  await act(async () => {resolveUpload();});
  expect(setPendingAttempt).not.toHaveBeenCalled();
  expect(openModal).not.toHaveBeenCalled();
});

test('a failed re-record keeps the previous audio available for recovery', async () => {
  readPendingAudio.mockResolvedValue(new Blob(['previous audio'], { type: 'audio/webm' }));
  URL.createObjectURL = vi.fn(() => 'blob:previous'); URL.revokeObjectURL = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')) } });
  vi.stubGlobal('MediaRecorder', class {});
  render(<SpeakingDeskPage />);
  await screen.findByText('Decoded recording player');
  await userEvent.click(screen.getByRole('button', { name: 'Re-record' }));
  await userEvent.click(screen.getByRole('button', { name: 'Replace recording' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('permission was denied');
  expect(screen.getByText('Decoded recording player')).toBeInTheDocument();
  expect(deletePendingAudio).not.toHaveBeenCalled();
});

test('a recorder initialization failure releases the acquired microphone', async () => {
  const stop = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } });
  vi.stubGlobal('MediaRecorder', class { constructor() { throw new Error('Recorder unavailable'); } });
  render(<SpeakingDeskPage />);
  await userEvent.click(screen.getByRole('button', { name: 'Record' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('could not start');
  expect(stop).toHaveBeenCalledOnce();
});

test('only one microphone request can be pending', async () => {
  let resolve!: (stream: unknown) => void;
  const getUserMedia = vi.fn(() => new Promise(done => { resolve = done; }));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaRecorder', class { state = 'inactive'; start() {} });
  render(<SpeakingDeskPage />); const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Record' }));
  expect(screen.getByRole('button', { name: 'Opening microphone...' })).toBeDisabled();
  expect(getUserMedia).toHaveBeenCalledOnce();
  await act(async () => { resolve({ getTracks: () => [{ stop: vi.fn() }] }); });
});

test('an upload failure retains raw recording and requires retry or explicit transcript-only choice', async () => {
  const stopTracks = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTracks }] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive'; mimeType = 'audio/webm';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['real recording'], { type: 'audio/webm' }) }); this.onstop?.(); }
  });
  URL.createObjectURL = vi.fn(() => 'blob:test-recording');
  URL.revokeObjectURL = vi.fn();
  putAudio.mockRejectedValueOnce(new Error('Offline'));
  render(<SpeakingDeskPage />);
  fireEvent.change(screen.getByRole('textbox', { name: 'Speaking transcript' }), { target: { value: 'I live in a small city.' } });
  await userEvent.click(screen.getByRole('button', { name: 'Record' }));
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(writePendingAudio).toHaveBeenCalledWith('account-1', 'speaking-1', '1', expect.any(Blob), expect.any(String));
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  const link = document.createElement('a');
  link.href = '/review';
  link.textContent = 'Leave practice';
  document.body.append(link);
  const navigate = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  act(() => { link.dispatchEvent(navigate); });
  expect(navigate.defaultPrevented).toBe(true);
  expect(screen.getByRole('dialog')).toHaveTextContent('Leave speaking practice?');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  link.remove();
  await userEvent.click(screen.getByRole('button', { name: 'Finish practice' }));
  expect(await screen.findByRole('button', { name: 'Retry upload' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Download recording' })).toHaveAttribute('href', 'blob:test-recording');
  expect(setPendingAttempt).not.toHaveBeenCalled();
  expect(openModal).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Continue with transcript only' }));
  await waitFor(() => expect(setPendingAttempt).toHaveBeenCalledWith(expect.objectContaining({ audioId: null, essay: 'I live in a small city.', practiceMode: 'speak-blind', targetErrorIds: ['error-1'] })));
  expect(screen.getByText('Decoded recording player')).toBeInTheDocument();
  expect(putAudio).toHaveBeenCalledTimes(1);
});

test('a durable pending recording restores and survives cancelled completion until explicitly cleared', async () => {
  const blob = new Blob(['pending actual audio'], { type: 'audio/webm' });
  readPendingAudio.mockResolvedValue(blob);
  URL.createObjectURL = vi.fn(() => 'blob:restored');
  URL.revokeObjectURL = vi.fn();
  putAudio.mockResolvedValue(undefined);
  const view = render(<SpeakingDeskPage />);
  expect(await screen.findByText('Decoded recording player')).toBeInTheDocument();
  expect(readPendingAudio).toHaveBeenCalledWith('account-1', 'speaking-1', '1');
  fireEvent.change(screen.getByRole('textbox', { name: 'Speaking transcript' }), { target: { value: 'Restored answer.' } });
  await userEvent.click(screen.getByRole('button', { name: 'Finish practice' }));
  expect(openModal).toHaveBeenCalledWith('save');
  expect(deletePendingAudio).not.toHaveBeenCalled();
  const unload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  view.unmount();
  expect(deletePendingAudio).not.toHaveBeenCalled();
  render(<SpeakingDeskPage />);
  expect(await screen.findByText('Decoded recording player')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Clear audio' }));
  await userEvent.click(screen.getByRole('button', { name: 'Clear recording' }));
  expect(deletePendingAudio).toHaveBeenCalledWith('account-1', 'speaking-1', '1', expect.any(String));
  expect(screen.queryByText('Decoded recording player')).not.toBeInTheDocument();
});

test('recorder errors and empty recordings stop tracks cleanly and report an alert without saving empty audio', async () => {
  const stopTracks = vi.fn();
  let latestRecorder!: {
    state: string;
    mimeType: string;
    ondataavailable: ((event: { data: Blob }) => void) | null;
    onstop: (() => void) | null;
    onerror: (() => void) | null;
    start: () => void;
    stop: () => void;
  };
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTracks }] }) } });
  vi.stubGlobal('MediaRecorder', function MockMediaRecorder() {
    const instance = {
      state: 'inactive',
      mimeType: 'audio/webm',
      ondataavailable: null as ((event: { data: Blob }) => void) | null,
      onstop: null as (() => void) | null,
      onerror: null as (() => void) | null,
      start() { instance.state = 'recording'; },
      stop() { instance.state = 'inactive'; instance.onstop?.(); },
    };
    latestRecorder = instance;
    return instance;
  });
  render(<SpeakingDeskPage />);
  await userEvent.click(screen.getByRole('button', { name: 'Record' }));
  act(() => { latestRecorder.onerror?.(); });
  expect(await screen.findByRole('alert')).toHaveTextContent('Recording failed. Try recording again');
  expect(stopTracks).toHaveBeenCalled();

  stopTracks.mockClear();
  await userEvent.click(screen.getByRole('button', { name: 'Record' }));
  await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('No audio was recorded');
  expect(stopTracks).toHaveBeenCalled();
  expect(writePendingAudio).not.toHaveBeenCalled();
  expect(screen.queryByText('Decoded recording player')).not.toBeInTheDocument();
});

test('speaking prompt/practice and part tabpanels expose valid ARIA associations when not in mock mode', () => {
  const { container } = render(<SpeakingDeskPage />);
  const recStrip = container.querySelector('.rec-strip');
  expect(recStrip).not.toHaveAttribute('role', 'status');
  const recLabel = container.querySelector('span.rec-label[role="status"]');
  expect(recLabel).toHaveTextContent('Microphone off');

  const promptPanel = container.querySelector('#speaking-prompt');
  const practicePanel = container.querySelector('#speaking-practice');
  expect(promptPanel).toHaveAttribute('role', 'tabpanel');
  expect(promptPanel).toHaveAttribute('aria-labelledby', 'speaking-tab-prompt');
  expect(practicePanel).toHaveAttribute('role', 'tabpanel');
  expect(practicePanel).toHaveAttribute('aria-labelledby', 'speaking-tab-practice');

  const partTab = screen.getByRole('tab', { name: 'Part 1' });
  expect(partTab).toHaveAttribute('id', 'speaking-part-tab-1');
  expect(partTab).toHaveAttribute('aria-controls', 'speaking-part-panel');

  const deskGrid = container.querySelector('.desk-grid');
  expect(deskGrid).toHaveAttribute('id', 'speaking-part-panel');
  expect(deskGrid).toHaveAttribute('role', 'tabpanel');
  expect(deskGrid).toHaveAttribute('aria-labelledby', 'speaking-part-tab-1');
});

test('speaking mock mode omits part tabpanel attributes so aria-labelledby never dangles', () => {
  desk.activePlanId = 'mock-1';
  desk.plans = [{ id: 'mock-1', kind: 'speaking-mock', status: 'in_progress', target: { questionId: 'speaking-1', part: '1' } as StudyPlan['target'] }];
  const { container } = render(<SpeakingDeskPage />);
  expect(screen.queryByRole('tablist', { name: 'Speaking part' })).not.toBeInTheDocument();

  const deskGrid = container.querySelector('.desk-grid');
  expect(deskGrid).not.toHaveAttribute('id');
  expect(deskGrid).not.toHaveAttribute('role');
  expect(deskGrid).not.toHaveAttribute('aria-labelledby');

  expect(container.querySelector('#speaking-prompt')).toHaveAttribute('role', 'tabpanel');
  expect(container.querySelector('#speaking-practice')).toHaveAttribute('role', 'tabpanel');
});

test('speaking desk shows WPM, filler counts, saved vocabulary chips, and speaking-3 audio opt-in', async () => {
  const stopTracks = vi.fn();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTracks }] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive'; mimeType = 'audio/webm';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) }); this.onstop?.(); }
  });
  URL.createObjectURL = vi.fn(() => 'blob:speaking-3'); URL.revokeObjectURL = vi.fn();
  putAudio.mockResolvedValue(undefined);
  vi.useFakeTimers();

  render(<SpeakingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Record' }));
  await act(async () => { await Promise.resolve(); });
  act(() => vi.advanceTimersByTime(10_000));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop' })); });
  vi.useRealTimers();

  const transcript = Array.from({ length: 20 }, () => 'resilient').join(' ') + ' um actually';
  fireEvent.change(screen.getByRole('textbox', { name: 'Speaking transcript' }), { target: { value: transcript } });

  expect(screen.getByText(/WPM/i)).toBeInTheDocument();
  expect(screen.getByText(/Fillers?:\s*2/i)).toBeInTheDocument();
  expect(screen.getByText(/Used saved words/i)).toBeInTheDocument();
  expect(screen.getByText('resilient')).toBeInTheDocument();

  const audioOptIn = screen.getByRole('checkbox', { name: /Include audio for pronunciation scoring/i });
  expect(audioOptIn.closest('label')).toHaveClass('check-field');
  expect(audioOptIn.closest('label')).not.toHaveClass('intensive-review-choice');
  expect(audioOptIn).not.toBeChecked();
  fireEvent.click(audioOptIn);
  expect(audioOptIn).toBeChecked();
  expect(document.body.textContent).not.toMatch(/speaking-3/);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Finish practice' })); });
  await waitFor(() => expect(setPendingAttempt).toHaveBeenCalledWith(expect.objectContaining({ audioAssessed: true })));
});

test('feature-detected SpeechRecognition appends transcripts and cleans up on unmount or prompt switch', async () => {
  // Without SpeechRecognition, the Live transcript toggle stays hidden
  const withoutApi = render(<SpeakingDeskPage />);
  expect(screen.queryByRole('button', { name: /Live transcript/i })).not.toBeInTheDocument();
  withoutApi.unmount();

  type MockSpeechRecognitionInstance = {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
    onerror: ((event: unknown) => void) | null;
    onend: (() => void) | null;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    abort: ReturnType<typeof vi.fn>;
  };
  let latestInstance!: MockSpeechRecognitionInstance;
  const stopMock = vi.fn();
  const abortMock = vi.fn();
  vi.stubGlobal('SpeechRecognition', function MockSpeechRecognition() {
    const instance: MockSpeechRecognitionInstance = {
      continuous: false,
      interimResults: false,
      lang: 'en-US',
      onresult: null,
      onerror: null,
      onend: null,
      start: vi.fn(),
      stop: stopMock,
      abort: abortMock,
    };
    latestInstance = instance;
    return instance;
  });

  const view = render(<SpeakingDeskPage />);
  const toggle = screen.getByRole('button', { name: /Live transcript \(beta\)/i });
  fireEvent.click(toggle);
  expect(latestInstance).not.toBeNull();
  expect(latestInstance.start).toHaveBeenCalledOnce();

  act(() => {
    latestInstance.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'I live in Melbourne.' } }],
    });
  });
  expect(screen.getByRole('textbox', { name: 'Speaking transcript' })).toHaveValue('I live in Melbourne.');

  // Switching prompt or unmounting cleanly stops and detaches handlers
  view.unmount();
  expect(stopMock.mock.calls.length + abortMock.mock.calls.length).toBeGreaterThanOrEqual(1);
});

test('popstate departure while speaking recording is unsaved opens confirmation dialog and cancels cleanly', async () => {
  readPendingAudio.mockResolvedValue(new Blob(['unsaved audio'], { type: 'audio/webm' }));
  URL.createObjectURL = vi.fn(() => 'blob:popstate'); URL.revokeObjectURL = vi.fn();
  await act(async () => { render(<SpeakingDeskPage />); });
  const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
  await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
  expect(await screen.findByRole('dialog')).toHaveTextContent(/Leave speaking practice\?/i);
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(backSpy).not.toHaveBeenCalled();
});

test('Reset speaking timers skips confirmation at default and confirms when running or elapsed', async () => {
  vi.useFakeTimers();
  const view = render(<SpeakingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Start timer' }));
  act(() => vi.advanceTimersByTime(4000));
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:26');
  vi.useRealTimers();

  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Reset speaking timers?');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:26');

  fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
  await userEvent.click(screen.getByRole('button', { name: 'Reset timers' }));
  expect(view.container.querySelector('.timer')).toHaveTextContent('0:30');
  expect(screen.getByRole('button', { name: 'Start timer' })).toBeInTheDocument();
});

test('Continue earlier attempt confirms before replacing an unsaved recording', async () => {
  desk.mode = 'speak-notes';
  readPendingAudio.mockResolvedValue(new Blob(['unsaved audio'], { type: 'audio/webm' }));
  URL.createObjectURL = vi.fn(() => 'blob:unsaved'); URL.revokeObjectURL = vi.fn();
  desk.sessions = [{ id: 's-prev', skill: 'speaking', questionId: 'speaking-1', part: '1', essay: 'Earlier.', words: 1, date: '2026-10-01T09:00:00.000Z' }];
  await act(async () => { render(<SpeakingDeskPage />); });
  expect(screen.getByText('Decoded recording player')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Replace unsaved recording?');
  expect(startTargetedPractice).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(startTargetedPractice).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await userEvent.click(screen.getByRole('button', { name: 'Continue anyway' }));
  expect(startTargetedPractice).toHaveBeenCalledWith(desk.sessions[0]);
});

test('live speech recognition uses UK/US accent and renders interim transcript until finalized or stopped', async () => {
  type MockSpeechRecognitionInstance = {
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onresult: ((event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
    onerror: ((event: unknown) => void) | null;
    onend: (() => void) | null;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    abort: ReturnType<typeof vi.fn>;
  };
  let latestInstance!: MockSpeechRecognitionInstance;
  vi.stubGlobal('SpeechRecognition', function MockSpeechRecognition() {
    const instance: MockSpeechRecognitionInstance = {
      continuous: false,
      interimResults: false,
      lang: '',
      onresult: null,
      onerror: null,
      onend: null,
      start: vi.fn(),
      stop: vi.fn(),
      abort: vi.fn(),
    };
    latestInstance = instance;
    return instance;
  });

  desk.accent = 'uk';
  const view = render(<SpeakingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: /Live transcript \(beta\)/i }));
  expect(latestInstance.lang).toBe('en-GB');

  act(() => {
    latestInstance.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: 'I currently' } }],
    });
  });
  const interim = view.container.querySelector('.speaking-interim-transcript');
  expect(interim).toBeInTheDocument();
  expect(interim).toHaveTextContent('I currently');

  act(() => {
    latestInstance.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: 'I currently live in Leeds.' } }],
    });
  });
  expect(screen.getByRole('textbox', { name: 'Speaking transcript' })).toHaveValue('I currently live in Leeds.');
  expect(view.container.querySelector('.speaking-interim-transcript')).not.toBeInTheDocument();

  act(() => {
    latestInstance.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: 'It is quiet' } }],
    });
  });
  expect(view.container.querySelector('.speaking-interim-transcript')).toHaveTextContent('It is quiet');
  fireEvent.click(screen.getByRole('button', { name: 'Stop live transcript' }));
  expect(view.container.querySelector('.speaking-interim-transcript')).not.toBeInTheDocument();

  desk.accent = 'us';
  view.rerender(<SpeakingDeskPage />);
  fireEvent.click(screen.getByRole('button', { name: /Live transcript \(beta\)/i }));
  expect(latestInstance.lang).toBe('en-US');
});

test('Use story notes inserts directly into empty notes and confirms before appending to existing notes', async () => {
  desk.part = '2';
  desk.mode = 'speak-notes';
  desk.stories = [{ id: 'st-1', title: 'Train ride', people: 'Sam', place: 'York', time: 'May', event: 'Scenic route', feeling: 'Calm', topicIds: ['speaking-2'] }];
  render(<SpeakingDeskPage />);

  const notesInput = screen.getByRole('textbox', { name: 'Preparation notes' });
  expect(notesInput).toHaveValue('');

  await userEvent.click(screen.getByRole('button', { name: 'Use story notes' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(notesInput).toHaveValue('Title: Train ride\nPeople: Sam\nPlace: York\nTime: May\nEvent: Scenic route\nFeeling: Calm');

  fireEvent.change(notesInput, { target: { value: 'My custom opening' } });
  await userEvent.click(screen.getByRole('button', { name: 'Use story notes' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Append story notes?');
  await userEvent.click(screen.getByRole('button', { name: 'Append story notes' }));
  expect(notesInput).toHaveValue('My custom opening\n\nTitle: Train ride\nPeople: Sam\nPlace: York\nTime: May\nEvent: Scenic route\nFeeling: Calm');
});

test('Part 1 prompt selectors show pending audio and draft status dots without changing button names', async () => {
  const [p1, p2] = speakingPrompts({ id: 'speaking-1', title: 'Your home', part: 1, questions: ['Where do you live?', 'What do you like about your home?'] }, '1');
  desk.drafts[p2.promptKey] = { transcript: 'A cosy flat near the park.' };
  readPendingAudio.mockImplementation(async (_owner, _topic, _part, key) => (key === p1.promptKey ? new Blob(['audio']) : null));
  URL.createObjectURL = vi.fn(() => 'blob:p1'); URL.revokeObjectURL = vi.fn();

  await act(async () => { render(<SpeakingDeskPage />); });

  const btn1 = screen.getByRole('button', { name: '1. Where do you live?' });
  const btn2 = screen.getByRole('button', { name: '2. What do you like about your home?' });
  expect(btn1).toHaveAttribute('aria-description', 'Unsaved recording');
  expect(btn1.querySelector('.speak-q-dot.is-audio')).toBeInTheDocument();
  expect(btn2).toHaveAttribute('aria-description', 'Draft saved');
  expect(btn2.querySelector('.speak-q-dot.is-draft')).toBeInTheDocument();
});
