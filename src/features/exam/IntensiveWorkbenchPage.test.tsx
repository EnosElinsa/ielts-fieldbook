import { selectChoice } from '../../../tests/selectChoice';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { IntensiveWorkbenchPage } from './IntensiveWorkbenchPage';
import type { ExamAttempt, ExamCatalog, IntensiveSession } from '../../domain/exam/types';
import type { StudyPlan } from '../../domain/plans';
import { createIntensiveSession } from '../../domain/exam/intensive';
import { useExamAttempt } from './useExamAttempt';
import { completeReceptivePlanIfMatched } from '../../lib/receptivePlans';

type MockWorkbenchState = {
  intensiveSessions: IntensiveSession[];
  plans?: Array<Partial<StudyPlan>>;
  examAttempts?: Array<Partial<ExamAttempt>>;
  activePlanId?: string | null;
};

type MockWorkbenchFieldbook = {
  state: MockWorkbenchState;
  stateRef: { current: MockWorkbenchState };
  ensurePlanningRows: ReturnType<typeof vi.fn>;
  setState: ReturnType<typeof vi.fn>;
  setEditingVocabularyId: ReturnType<typeof vi.fn>;
  setVocabularySeed: ReturnType<typeof vi.fn>;
  openModal: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
};

const mocks = vi.hoisted(() => ({
  owner: 'one',
  fb: null as unknown as MockWorkbenchFieldbook,
  catalog: null as unknown as ExamCatalog,
  recovery: new Map<string, Record<string, unknown>>(),
  putAudio: vi.fn().mockResolvedValue(undefined),
}));
const intensiveRecovery = (key = 'one:intensive:part') => mocks.recovery.get(key) as Record<string, IntensiveSession>;
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../storage/remote', () => ({ accountId: () => mocks.owner }));
vi.mock('../../storage/examCatalog', async importOriginal => ({ ...await importOriginal<typeof import('../../storage/examCatalog')>(), loadExamSections: async () => mocks.catalog, resolveExamAsset: async () => '/audio.mp3' }));
vi.mock('../../storage/examRecovery', () => ({ readExamRecovery: (owner: string, key: string) => mocks.recovery.get(`${owner}:${key}`), readExamRecoveries: (owner: string, scope: string) => [...mocks.recovery].filter(([key]) => key === `${owner}:${scope}` || key.startsWith(`${owner}:${scope}:`)).map(([, data]) => structuredClone(data)), writeExamRecovery: (owner: string, key: string, data: unknown) => mocks.recovery.set(`${owner}:${key}`, structuredClone(data) as Record<string, unknown>), clearExamRecovery: (owner: string, key: string) => mocks.recovery.delete(`${owner}:${key}`) }));
vi.mock('../../storage/audio', () => ({ putAudio: mocks.putAudio, getAudio: async () => null }));
vi.mock('../../storage/pendingAudio', () => ({ readPendingAudio: async () => null, writePendingAudio: async () => true, deletePendingAudio: async () => true }));
vi.mock('../../components/SessionAudioPlayer', () => ({ RecordingPlayer: () => <p>Recording preview</p>, SessionAudioPlayer: () => <p>Saved recording</p> }));
vi.mock('./IntensiveAudio', () => ({ IntensiveAudio: (props: { onReplay: () => void; onSentenceEnd: () => void }) => <><button onClick={() => { props.onReplay(); props.onSentenceEnd(); }}>Play test sentence</button><button onClick={props.onSentenceEnd}>Finish ongoing play</button></> }));

const provenance = { sourceUrl: 'https://example.org', sourceVersion: '1', fetchedAt: '2026-01-01', contentHash: 'hash', authorization: 'owned' };
const catalog: ExamCatalog = { schemaVersion: 1, papers: [], questions: [], passages: [], sections: [{ id: 'part', paperId: 'paper', skill: 'listening', part: 1, title: 'Journey', questionTypes: [], questionCount: 0, assetId: 'audio', status: 'ready', provenance, sentences: [{ id: 's1', text: 'The train leaves at nine.', start: 0, end: 3, alignment: 'source' }, { id: 's2', text: 'Please bring your ticket.', start: 3, end: 6, alignment: 'source' }] }], assets: [{ id: 'audio', paperId: 'paper', kind: 'audio', storagePath: 'audio.mp3', sourceUrl: 'https://example.org/audio', provenance }] };
const open = (path = '/') => render(<MemoryRouter initialEntries={[path]}><IntensiveWorkbenchPage sectionId="part" /></MemoryRouter>);
function NavigationProbe() {
  const location = useLocation(); const navigate = useNavigate();
  return <><output aria-label="Sentence URL">{location.search}</output><button onClick={() => navigate(-1)}>Browser back</button></>;
}
function RecallProbe() {
  const location = useLocation(); const navigate = useNavigate();
  return <button onClick={() => navigate(`${location.pathname}?sentence=s1&recall=due`)}>Revisit current sentence</button>;
}
beforeEach(() => {
  mocks.catalog = structuredClone(catalog); mocks.owner = 'one'; mocks.recovery.clear(); mocks.putAudio.mockReset().mockResolvedValue(undefined);
  const state: MockWorkbenchState = { intensiveSessions: [] };
  mocks.fb = { state, stateRef: { current: state }, ensurePlanningRows: vi.fn().mockResolvedValue(undefined), setState: vi.fn((next: MockWorkbenchState) => { mocks.fb.state = next; }), setEditingVocabularyId: vi.fn(), setVocabularySeed: vi.fn(), openModal: vi.fn(), persistNow: vi.fn(async (draft: MockWorkbenchState) => { mocks.fb.state = draft; mocks.fb.stateRef.current = draft; return true; }) };
  const NativeURL = globalThis.URL;
  vi.stubGlobal('URL', Object.assign(NativeURL, { createObjectURL: () => 'blob:recording', revokeObjectURL: vi.fn() }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each(['correct', 'partial', 'wrong'] as const)('finishing %s dictation uses the default review choice', async dictationResult => {
  mocks.fb.state.intensiveSessions = [{ ...createIntensiveSession('part', 's1'), stage: 4, listened: true, dictationResult, shadowingAudioId: 'recording', blindReplayDone: true, selfRating: 5 }];
  const user = userEvent.setup(); open();
  const choice = await screen.findByRole('checkbox', { name: 'Add this sentence to listening review' });
  expect((choice as HTMLInputElement).checked).toBe(dictationResult !== 'correct');
  await user.click(screen.getByRole('button', { name: 'Finish practice' }));
  await screen.findByRole('heading', { name: 'Practice complete' });
  expect(Boolean(mocks.fb.stateRef.current.intensiveSessions[0].nextReviewAt)).toBe(dictationResult !== 'correct');
});

it('a failed review opt-out restores the due sentence and automatic plan, then retries safely', async () => {
  const sentence = { ...createIntensiveSession('part', 's1'), stage: 6, dictationResult: 'partial' as const, completedAt: '2020-01-01', nextReviewAt: '2020-01-02', shadowingAudioId: 'recording' };
  const plan = { id: 'pending-review', origin: 'automatic' as const, status: 'pending' as const, kind: 'listening-intensive', target: { type: 'intensive', reviewMode: 'listening-check', sectionId: 'part', sentenceId: 's1' } as StudyPlan['target'] };
  mocks.fb.state.intensiveSessions = [sentence]; mocks.fb.state.plans = [plan];
  mocks.fb.persistNow.mockImplementationOnce(async (draft: MockWorkbenchState) => { mocks.fb.stateRef.current = draft; mocks.fb.state = draft; return false; });
  const user = userEvent.setup(); open();
  const choice = await screen.findByRole('checkbox', { name: 'Include this sentence in listening review' });
  await user.click(choice);
  await screen.findByText('Could not save your review choice. Please try again.');
  expect(choice).toBeChecked();
  expect(mocks.fb.stateRef.current.intensiveSessions[0]).toEqual(sentence);
  expect(mocks.fb.stateRef.current.plans![0]).toEqual(plan);
  expect(screen.getByRole('heading', { name: 'Listening review due' })).toBeInTheDocument();
  await user.click(choice);
  await waitFor(() => expect(choice).not.toBeChecked());
  expect(mocks.fb.stateRef.current.intensiveSessions[0]).toMatchObject({ reviewEnabled: false, shadowingAudioId: 'recording' });
  expect(mocks.fb.stateRef.current.plans![0]).toMatchObject({ status: 'skipped', skipReason: 'no-longer-due' });
  expect(screen.queryByText(/Next review:/)).not.toBeInTheDocument();
});

it('returns to the exact review after sentence navigation and reopening the intensive URL', async () => {
  const origin = '/listening/review/attempt-one?planId=review-task#exam-review-q2';
  const path = '/listening/intensive/part?sentence=s1&returnTo=' + encodeURIComponent(origin);
  const view = render(<MemoryRouter initialEntries={[path]}><IntensiveWorkbenchPage sectionId="part" /><NavigationProbe /></MemoryRouter>);
  const back = await screen.findByRole('link', { name: 'Back to review' });
  expect(back).toHaveAttribute('href', origin);
  await selectChoice(await screen.findByLabelText('Jump to sentence'), 'Sentence 2');
  expect(new URLSearchParams(screen.getByLabelText('Sentence URL').textContent!).get('returnTo')).toBe(origin);
  view.unmount();
  open('/listening/intensive/part?sentence=s2&returnTo=' + encodeURIComponent(origin));
  expect(await screen.findByRole('link', { name: 'Back to review' })).toHaveAttribute('href', origin);
});

it.each(['https://example.com', '//example.com', '/account', '/listening/../account'])('ignores an invalid intensive return destination: %s', async returnTo => {
  open('/listening/intensive/part?returnTo=' + encodeURIComponent(returnTo));
  expect(await screen.findByRole('link', { name: 'Listening practice' })).toHaveAttribute('href', '/listening/part');
});

it('stores sentence navigation in history and restores the last sentence after reopening', async () => {
  const user = userEvent.setup();
  const view = render(<MemoryRouter><IntensiveWorkbenchPage sectionId="part" /><NavigationProbe /></MemoryRouter>);
  await user.type(await screen.findByRole('textbox', { name: 'Sentence dictation' }), 'first draft');
  await selectChoice(await screen.findByLabelText('Jump to sentence'), 'Sentence 2');
  expect(screen.getByLabelText('Sentence URL')).toHaveTextContent('sentence=s2');
  await user.click(screen.getByRole('button', { name: 'Browser back' }));
  expect(await screen.findByRole('textbox', { name: 'Sentence dictation' })).toHaveValue('first draft');
  await selectChoice(await screen.findByLabelText('Jump to sentence'), 'Sentence 2');
  view.unmount(); open();
  expect(await screen.findByRole('heading', { name: 'Sentence 2 / 2' })).toBeInTheDocument();
});

it('keeps a failed completion pending across reopening and retries the same scheduled cycle', async () => {
  const ready = { ...createIntensiveSession('part', 's1'), stage: 4, listened: true, dictationResult: 'correct' as const, shadowingAudioId: 'recording', blindReplayDone: true, selfRating: 5 as const };
  mocks.fb.state.intensiveSessions = [ready];
  mocks.fb.persistNow.mockImplementationOnce(async (draft: MockWorkbenchState) => { mocks.fb.state = draft; mocks.fb.stateRef.current = draft; return false; });
  const user = userEvent.setup(); const view = open();
  await user.click(await screen.findByRole('button', { name: 'Finish practice' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
  expect(screen.queryByRole('button', { name: 'Review scheduled' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Start blind review' })).not.toBeInTheDocument();
  const cycle = intensiveRecovery().s1;
  view.unmount(); open();
  await user.click(await screen.findByRole('button', { name: 'Retry saving practice' }));
  expect(await screen.findByRole('heading', { name: 'Practice complete' })).toBeInTheDocument();
  expect(mocks.fb.state.intensiveSessions[0].completedAt).toBe(cycle.completedAt);
  expect(mocks.fb.state.intensiveSessions[0].nextReviewAt).toBe(cycle.nextReviewAt);
});

it('serializes saves while switching sentences so a later draft cannot be overwritten', async () => {
  let resolveFirst: (saved: boolean) => void = () => {};
  mocks.fb.persistNow.mockImplementationOnce(() => new Promise<boolean>(resolve => { resolveFirst = resolve; }));
  const user = userEvent.setup(); open();
  await user.type(await screen.findByRole('textbox', { name: 'Sentence dictation' }), 'first');
  await selectChoice(await screen.findByLabelText('Jump to sentence'), 'Sentence 2');
  await user.type(screen.getByLabelText('Sentence dictation'), 'second');
  await selectChoice(await screen.findByLabelText('Jump to sentence'), 'Sentence 1');
  expect(mocks.fb.persistNow).toHaveBeenCalledTimes(1);
  resolveFirst(true);
  await waitFor(() => expect(mocks.fb.state.intensiveSessions.find((row) => row.sentenceId === 's2')?.transcriptInput).toBe('second'));
});

it('finishes saving a listening review before sentence navigation can queue an older snapshot', async () => {
  const previous = { ...createIntensiveSession('part', 's1'), stage: 6, completedAt: '2020-01-01', nextReviewAt: '2020-01-02', transcriptInput: 'Saved dictation', shadowingAudioId: 'saved-audio' };
  mocks.fb.state.intensiveSessions = [previous];
  let finish: () => void = () => {};
  mocks.fb.persistNow.mockImplementationOnce((draft: MockWorkbenchState) => new Promise<boolean>(resolve => { finish = () => { mocks.fb.state = draft; mocks.fb.stateRef.current = draft; resolve(true); }; }));
  const user = userEvent.setup(); open();
  await user.click(await screen.findByRole('button', { name: 'Start listening review' }));
  await user.click(screen.getByRole('button', { name: 'Play test sentence' }));
  await selectChoice(screen.getByLabelText('How much did you understand?'), '5 · Clear and fluent');
  await user.click(screen.getByRole('button', { name: 'Save review and schedule next' }));
  const next = screen.getByRole('button', { name: /^Sentence 2/ });
  expect(next).toBeDisabled();
  await user.click(next);
  expect(mocks.fb.persistNow).toHaveBeenCalledTimes(1);
  finish();
  expect(await screen.findByText('Review saved')).toBeInTheDocument();
  await user.click(next);
  expect(await screen.findByRole('heading', { name: 'Sentence 2 / 2' })).toBeInTheDocument();
  await waitFor(() => expect(mocks.fb.persistNow).toHaveBeenCalledTimes(2));
  expect(mocks.fb.stateRef.current.intensiveSessions[0]).toMatchObject({ completedAt: previous.completedAt, transcriptInput: previous.transcriptInput, shadowingAudioId: previous.shadowingAudioId, listeningReviews: [{ selfRating: 5 }] });
});

it('a failed listening-review save rolls back optimistic scheduling and task completion before cancellation', async () => {
  const previous = { ...createIntensiveSession('part', 's1'), stage: 6, completedAt: '2020-01-01', nextReviewAt: '2020-01-02' };
  const plan = { id: 'review-plan', kind: 'listening-intensive', sectionId: 'part', sentenceId: 's1', status: 'in_progress', startedAt: '2026-01-01', target: { type: 'intensive', reviewMode: 'listening-check' } };
  Object.assign(mocks.fb.state, { intensiveSessions: [previous], plans: [plan], activePlanId: plan.id });
  mocks.fb.persistNow.mockImplementationOnce(async (draft: MockWorkbenchState) => { completeReceptivePlanIfMatched(draft as unknown as Parameters<typeof completeReceptivePlanIfMatched>[0]); mocks.fb.state = draft; mocks.fb.stateRef.current = draft; return false; });
  const user = userEvent.setup(); const view = open('/?sentence=s1&planId=review-plan');
  await user.click(await screen.findByRole('button', { name: 'Start listening review' }));
  await user.click(screen.getByRole('button', { name: 'Play test sentence' }));
  await selectChoice(screen.getByLabelText('How much did you understand?'), '5 · Clear and fluent');
  await user.click(screen.getByRole('button', { name: 'Save review and schedule next' }));
  await screen.findByRole('button', { name: 'Retry saving review' });
  expect(mocks.fb.stateRef.current.intensiveSessions).toEqual([previous]);
  expect(mocks.fb.stateRef.current.plans).toEqual([plan]);
  expect(mocks.fb.stateRef.current.activePlanId).toBe(plan.id);
  await user.click(screen.getByRole('button', { name: 'Cancel review' }));
  view.unmount(); open('/?sentence=s1');
  expect(await screen.findByRole('heading', { name: 'Listening review due' })).toBeInTheDocument();
});

it('keeps saved due sentences eligible for blind recall when another sentence has an unsaved draft', async () => {
  const completed = { ...createIntensiveSession('part', 's1'), stage: 6, listened: true, revealed: true, transcriptInput: 'old answer', dictationResult: 'correct' as const, reviewEnabled: true, shadowingAudioId: 'recording', completedAt: '2026-01-01', nextReviewAt: '2099-01-01' };
  mocks.fb.state.intensiveSessions = [completed];
  const user = userEvent.setup(); const view = open();
  await user.click(await screen.findByRole('button', { name: /^Sentence 2\s*Not started$/ }));
  await user.type(screen.getByLabelText('Sentence dictation'), 'unsaved second sentence');
  view.unmount();
  // Time passes while the draft for the other sentence remains local.
  mocks.fb.state.intensiveSessions[0].nextReviewAt = '2026-01-02';
  intensiveRecovery().s1.nextReviewAt = '2026-01-02';
  open('/?sentence=s1');
  expect(await screen.findByRole('heading', { name: 'Listening review due' })).toBeInTheDocument();
  expect(screen.queryByLabelText('Sentence dictation')).not.toBeInTheDocument();
  expect(screen.queryByText('old answer')).not.toBeInTheDocument();
});

it('jumps directly to a sentence while preserving the current dictation', async () => {
  const user = userEvent.setup(); open();
  await user.type(await screen.findByRole('textbox', { name: 'Sentence dictation' }), 'My first draft');
  await selectChoice(await screen.findByLabelText('Jump to sentence'), 'Sentence 2');
  expect(screen.getByRole('heading', { name: 'Sentence 2 / 2' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Sentence dictation' })).toHaveValue('');
  await selectChoice(await screen.findByLabelText('Jump to sentence'), 'Sentence 1');
  expect(screen.getByRole('textbox', { name: 'Sentence dictation' })).toHaveValue('My first draft');
  expect(screen.getByRole('link', { name: 'Listening practice' })).toHaveAttribute('href', '/listening/part');
});

it('only the active step section is open and sentence rows use status words', async () => {
  mocks.fb.state.intensiveSessions = [{ ...createIntensiveSession('part', 's2'), stage: 1, listened: true }];
  const user = userEvent.setup(); const { container } = open();
  await screen.findByRole('textbox', { name: 'Sentence dictation' });
  const sections = () => [...container.querySelectorAll<HTMLDetailsElement>('details.intensive-step')];
  expect(sections()).toHaveLength(4);
  expect(sections().map(section => section.open)).toEqual([true, false, false, false]);
  expect(screen.getAllByRole('listitem').filter(item => item.closest('ol')?.getAttribute('aria-label') === 'Intensive listening method').map(item => item.textContent)).toEqual(['1Listen for the gist', '2Dictate and compare', '3Shadow and re-listen', '4Rate and finish']);
  expect(sections()[1]).toHaveTextContent('Available after step 1');
  expect(screen.getByRole('button', { name: /^Sentence 1\s*Not started$/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Sentence 2\s*In progress$/ })).toBeInTheDocument();
  expect(container.querySelector('.intensive-sentences')).not.toHaveTextContent('%');
  await user.click(await screen.findByRole('button', { name: 'Play test sentence' }));
  await waitFor(() => expect(sections().map(section => section.open)).toEqual([false, true, false, false]));
  expect(sections()[0]).toHaveTextContent('Done');
});

it('explains pending requirements and updates the completion checklist', async () => {
  const user = userEvent.setup(); open();
  const compare = await screen.findByRole('button', { name: 'Compare with transcript' });
  expect(compare).toHaveAccessibleDescription('Play this sentence to the end before comparing.');
  expect(screen.getByRole('button', { name: 'Record shadowing' })).toHaveAccessibleDescription('Compare your dictation with the transcript to unlock recording.');
  expect(screen.getByRole('link', { name: 'Dictate and compare' })).toHaveAttribute('href', '#intensive-dictation');
  await user.click(await screen.findByRole('button', { name: 'Play test sentence' }));
  expect(compare).toHaveAccessibleDescription('Write your first attempt before comparing.');
  await user.type(screen.getByRole('textbox', { name: 'Sentence dictation' }), 'The train leaves at nine');
  await user.click(compare);
  expect(screen.getByRole('list', { name: 'Sentence completion checklist' })).toHaveTextContent('Dictation compared · Complete');
});

it('captures source vocabulary after comparison and hides source tools for blind listening', async () => {
  const ready = { ...createIntensiveSession('part', 's1'), stage: 3, listened: true, revealed: true, transcriptInput: 'The train leaves', dictationResult: 'partial' as const, shadowingAudioId: 'recording' };
  mocks.fb.state.intensiveSessions = [ready];
  const user = userEvent.setup(); open();
  const original = await screen.findByText('The train leaves at nine.');
  fireEvent.keyDown(original, { key: 'Enter' });
  await user.click(screen.getByRole('button', { name: 'Add selected text to vocabulary' }));
  expect(mocks.fb.setVocabularySeed).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'part', sources: [expect.objectContaining({ exam: expect.objectContaining({ sectionId: 'part', sentenceId: 's1', blockId: 'sentence:s1', start: 0, end: 25 }) })] }));
  await user.click(screen.getByRole('button', { name: 'Hide transcript for blind re-listening' }));
  expect(screen.queryByText('The train leaves at nine.')).not.toBeInTheDocument();
  expect(screen.queryByRole('toolbar', { name: 'Selected text tools' })).not.toBeInTheDocument();
});

function MockSourceBacklink({ planId, retryId }: { planId?: string; retryId?: string }) {
  const controller = useExamAttempt('listening', 'paper', 'mock', mocks.catalog, undefined, retryId, planId);
  return <>{controller.leaveDialog}<button type="button" onClick={controller.start}>Start mock</button><Link to='/listening/intensive/part?sentence=s1'>Play source sentence</Link></>;
}

it.each([{}, { planId: 'planned' }, { retryId: 'previous', planId: 'retry-plan' }])('local active mock gates the source sentence backlink lookup for scope %j while retaining notes', async scope => {
  mocks.fb.state.intensiveSessions = [{ ...createIntensiveSession('part', 's1'), stage: 2, listened: true, revealed: true, dictationResult: 'correct' }];
  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/mock-source']}><Routes><Route path='/mock-source' element={<MockSourceBacklink {...scope} />} /><Route path='/listening/intensive/:sectionId' element={<IntensiveWorkbenchPage />} /></Routes></MemoryRouter>);
  await user.click(screen.getByRole('button', { name: 'Start mock' }));
  expect(mocks.fb.state.examAttempts || []).toEqual([]);
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
  await user.click(screen.getByRole('link', { name: 'Play source sentence' }));
  await user.click(await screen.findByRole('button', { name: 'Leave practice' }));
  fireEvent.keyDown(await screen.findByText('The train leaves at nine.'), { key: 'Enter' });
  expect(screen.getByRole('button', { name: 'Add note' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add selected text to vocabulary' })).not.toBeInTheDocument();
  expect(mocks.fb.setVocabularySeed).not.toHaveBeenCalled();
});

it('cloud active mock gates intensive lookup and a later submission restores it', async () => {
  mocks.fb.state.intensiveSessions = [{ ...createIntensiveSession('part', 's1'), stage: 2, listened: true, revealed: true, dictationResult: 'correct' }];
  const active = { id: 'mock', skill: 'listening' as const, mode: 'mock' as const, status: 'active' as const, sourceId: 'paper', sectionIds: ['part'], updatedAt: '2026-10-14T00:00:00Z' };
  mocks.fb.state.examAttempts = [active];
  mocks.recovery.set('one:listening:mock:paper', structuredClone(active));
  const rendered = open('/?sentence=s1');
  fireEvent.keyDown(await screen.findByText('The train leaves at nine.'), { key: 'Enter' });
  expect(screen.queryByRole('button', { name: 'Add selected text to vocabulary' })).not.toBeInTheDocument();
  mocks.fb.state.examAttempts = [{ ...active, status: 'completed' as const, updatedAt: '2026-10-14T00:01:00Z' }];
  rendered.rerender(<MemoryRouter><IntensiveWorkbenchPage sectionId='part' /></MemoryRouter>);
  fireEvent.keyDown(document.querySelector('[data-source-block="sentence:s1"]')!, { key: 'Enter' });
  expect(screen.getByRole('button', { name: 'Add selected text to vocabulary' })).toBeInTheDocument();
});

it('intensive lookup ignores another account mock and guards a newly active recovery after toolbar selection', async () => {
  mocks.fb.state.intensiveSessions = [{ ...createIntensiveSession('part', 's1'), stage: 2, listened: true, revealed: true, dictationResult: 'correct' }];
  const active = { id: 'mock', skill: 'listening', mode: 'mock', status: 'active', sourceId: 'paper', sectionIds: ['part'], updatedAt: '2026-10-14T00:00:00Z' };
  mocks.recovery.set('other:listening:mock:paper', active);
  const user = userEvent.setup(); open('/?sentence=s1');
  fireEvent.keyDown(await screen.findByText('The train leaves at nine.'), { key: 'Enter' });
  const lookup = screen.getByRole('button', { name: 'Add selected text to vocabulary' });
  mocks.recovery.set('one:listening:mock:paper:retry:previous:plan:next', active);
  await user.click(lookup);
  expect(mocks.fb.setVocabularySeed).not.toHaveBeenCalled();
  expect(mocks.fb.openModal).not.toHaveBeenCalled();
});

it('does not report all changes saved when newer dictation is still pending', async () => {
  let resolveSave: (saved: boolean) => void = () => {};
  mocks.fb.persistNow.mockImplementation(() => new Promise<boolean>(resolve => { resolveSave = resolve; }));
  const user = userEvent.setup(); open();
  const input = await screen.findByRole('textbox', { name: 'Sentence dictation' });
  await user.type(input, 'first');
  await user.click(screen.getByRole('button', { name: 'Save progress' }));
  await user.type(input, ' newer');
  resolveSave(true);
  expect(await screen.findByText('New changes waiting to save.')).toBeInTheDocument();
  expect(screen.queryByText('Progress saved.')).not.toBeInTheDocument();
  await waitFor(() => expect(intensiveRecovery().s1.transcriptInput).toBe('first newer'));
});

it('keeps the transcript blind until listening and dictation, recovers per account', async () => {
  const user = userEvent.setup();
  const view = open();
  const dictation = await screen.findByRole('textbox', { name: 'Sentence dictation' });
  expect(screen.queryByText('The train leaves at nine.')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Compare with transcript' })).toBeDisabled();
  await user.click(await screen.findByRole('button', { name: 'Play test sentence' }));
  await user.type(dictation, 'The train leaves nine');
  await user.click(screen.getByRole('button', { name: 'Compare with transcript' }));
  expect(await screen.findByText('Missing words')).toBeInTheDocument();
  expect(screen.getByText('at')).toHaveClass('dictation-missing');
  view.unmount();
  const resumed = open();
  expect(await screen.findByRole('textbox', { name: 'Sentence dictation' })).toHaveValue('The train leaves nine');
  resumed.unmount(); mocks.owner = 'two'; mocks.fb.state = { intensiveSessions: [] }; mocks.fb.stateRef.current = mocks.fb.state; open();
  expect(await screen.findByRole('textbox', { name: 'Sentence dictation' })).toHaveValue('');
});

it('shows unavailable timing explicitly and preserves unsaved work on save failure', async () => {
  mocks.catalog.sections[0].sentences[0].start = undefined;
  mocks.catalog.sections[0].sentences[0].end = undefined;
  mocks.fb.persistNow.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  open(); const user = userEvent.setup();
  expect(await screen.findByText(/Sentence timing unavailable/)).toBeInTheDocument();
  await user.type(screen.getByRole('textbox', { name: 'Sentence dictation' }), 'notes');
  await user.click(screen.getByRole('button', { name: 'Save progress' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
  await user.click(screen.getByRole('button', { name: 'Save progress' }));
  expect(await screen.findByText('Progress saved.')).toBeInTheDocument();
  expect(mocks.fb.persistNow.mock.calls[1][0].intensiveSessions[0].transcriptInput).toBe('notes');
});

it('recovers a denied microphone without marking the shadowing step complete', async () => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockRejectedValue(new Error('denied')) } });
  vi.stubGlobal('MediaRecorder', class {});
  const user = userEvent.setup(); open();
  await user.click(await screen.findByRole('button', { name: 'Play test sentence' }));
  await user.type(screen.getByRole('textbox', { name: 'Sentence dictation' }), 'The train leaves at nine');
  await user.click(screen.getByRole('button', { name: 'Compare with transcript' }));
  await user.click(screen.getByRole('button', { name: 'Record shadowing' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Microphone');
  expect(screen.getByRole('button', { name: 'Record shadowing' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Finish practice' })).toBeDisabled();
});

it('does not reveal another account’s state after a save changes account', async () => {
  const user = userEvent.setup(); open();
  await screen.findByRole('textbox', { name: 'Sentence dictation' });
  mocks.fb.persistNow.mockImplementation(async () => { mocks.owner = 'two'; return true; });
  await user.click(screen.getByRole('button', { name: 'Save progress' }));
  await waitFor(() => expect(screen.queryByText('Progress saved.')).not.toBeInTheDocument());
});
it('a due sentence offers a short listening review without clearing its saved practice', async () => {
  mocks.fb.state.intensiveSessions = [{ id: 'i1', sectionId: 'part', sentenceId: 's1', stage: 6, gist: 'old gist', transcriptInput: 'The train leaves at nine', errorReasons: [], dictationResult: 'correct', reviewEnabled: true, completedAt: '2020-01-01', nextReviewAt: '2020-01-02', updatedAt: '2020-01-01', speed: 1, loop: false, selfRating: 5, shadowingAudioId: 'old', replayCount: 1, listened: true, revealed: false }];
  const before = structuredClone(mocks.fb.state.intensiveSessions[0]);
  open();
  expect(await screen.findByRole('heading', { name: 'Listening review due' })).toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(mocks.fb.state.intensiveSessions[0]).toEqual(before);
  expect(mocks.recovery.has('one:intensive:part')).toBe(false);
  expect(screen.queryByText('Saved recording')).not.toBeInTheDocument();
});
it('viewing completed sentences needs no duplicate save and preserves both completions', async () => {
  const first = { ...createIntensiveSession('part', 's1'), stage: 6, completedAt: '2020-01-01', nextReviewAt: '2020-01-02', transcriptInput: 'The train leaves at nine.', shadowingAudioId: 'old-1' };
  const second = { ...first, id: 'i2', sentenceId: 's2', transcriptInput: 'Please bring your ticket.', shadowingAudioId: 'old-2' };
  mocks.fb.state.intensiveSessions = [first, second];
  open('/?sentence=s2');
  await screen.findByRole('heading', { name: 'Listening review due' });
  expect(screen.queryByRole('button', { name: 'Save progress' })).not.toBeInTheDocument();
  expect(mocks.fb.stateRef.current.intensiveSessions).toEqual([first, second]);
  await userEvent.click(screen.getByRole('button', { name: /^Sentence 1\s*Due$/ }));
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save progress' })).not.toBeInTheDocument();
  expect(mocks.fb.stateRef.current.intensiveSessions).toEqual([first, second]);
});

it('a sentence review opens only its exact saved sentence and preserves other sentences',async()=>{
  const first={...createIntensiveSession('part','s1'),stage:6,dictationResult:'partial' as const,completedAt:'2020-01-01',nextReviewAt:'2020-01-02',shadowingAudioId:'first'};
  const second={...first,id:'second',sentenceId:'s2',shadowingAudioId:'second'};
  mocks.fb.state.intensiveSessions=[first,second];
  open('/listening/intensive/part?sentence=s2&review=sentence&returnTo=%2Flistening%2Freview');
  await screen.findByRole('heading',{name:'Listening review due'});
  expect(screen.getByText('Sentence 2 · Listening review')).toBeInTheDocument();
  expect(screen.getByRole('link',{name:'Back to listening review'})).toHaveAttribute('href','/listening/review');
  expect(screen.queryByRole('heading',{name:'Sentences'})).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Jump to sentence')).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Next sentence'})).not.toBeInTheDocument();
  expect(screen.queryByText(/2 \/ 2 sentences completed/)).not.toBeInTheDocument();
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
  expect(mocks.fb.state.intensiveSessions).toEqual([first,second]);
});

it('a planned sentence cannot be replaced by a different sentence in the URL',async()=>{
  mocks.fb.state.plans=[{id:'selected',kind:'listening-intensive',target:{type:'intensive',sectionId:'part',sentenceId:'s2'} as StudyPlan['target']}];
  open('/listening/intensive/part?planId=selected&sentence=s1');
  expect(await screen.findByRole('heading',{name:'Sentence 2'})).toBeInTheDocument();
  expect(screen.queryByLabelText('Jump to sentence')).not.toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Sentences'})).not.toBeInTheDocument();
});

it('a legacy planned listening check keeps a single sentence without a review URL flag',async()=>{
  mocks.fb.state.plans=[{id:'legacy-review',kind:'listening-intensive',origin:'automatic',schemaVersion:2,completion:{type:'review',description:'Complete the selected sentence listening review.'},target:{type:'intensive',sectionId:'part',sentenceId:'s2'} as StudyPlan['target']}];
  mocks.fb.state.intensiveSessions=[{...createIntensiveSession('part','s2'),stage:6,dictationResult:'partial',completedAt:'2020-01-01',nextReviewAt:'2020-01-02'}];
  render(<MemoryRouter initialEntries={['/listening/intensive/part?planId=legacy-review&sentence=s1']}><IntensiveWorkbenchPage sectionId="part"/><NavigationProbe/></MemoryRouter>);
  expect(await screen.findByRole('heading',{name:'Listening review due'})).toBeInTheDocument();
  expect(screen.getByText('Sentence 2 · Listening review')).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Sentences'})).not.toBeInTheDocument();
  await waitFor(()=>expect(screen.getByLabelText('Sentence URL').textContent).toContain('review=sentence'));
  expect(new URLSearchParams(screen.getByLabelText('Sentence URL').textContent!).get('sentence')).toBe('s2');
});

it('a missing planned task never opens an unrelated full-section session',async()=>{
  open('/listening/intensive/part?planId=missing&sentence=s2');
  expect(await screen.findByText('Planned sentence unavailable')).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Sentences'})).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

it('loads an older task omitted from the active planning summary before showing its sentence',async()=>{
  let finish:()=>void=()=>{};
  const task={id:'old-task',kind:'listening-intensive',target:{type:'intensive',sectionId:'part',sentenceId:'s2'} as StudyPlan['target']};
  mocks.fb.ensurePlanningRows=vi.fn(()=>new Promise<void>(resolve=>{finish=()=>{mocks.fb.state.plans=[task];resolve();};}));
  open('/listening/intensive/part?planId=old-task&sentence=s1');
  await waitFor(()=>expect(mocks.fb.ensurePlanningRows).toHaveBeenCalledWith(['old-task']));
  expect(screen.queryByRole('heading',{name:'Sentences'})).not.toBeInTheDocument();
  finish();
  expect(await screen.findByRole('heading',{name:'Sentence 2'})).toBeInTheDocument();
  expect(screen.queryByLabelText('Jump to sentence')).not.toBeInTheDocument();
});

it('saving a single review preserves concurrent work and pending drafts for other sentences',async()=>{
  const first={...createIntensiveSession('part','s1'),gist:'Original note',updatedAt:'2026-01-01'};
  const second={...createIntensiveSession('part','s2'),stage:6,dictationResult:'partial' as const,completedAt:'2020-01-01',nextReviewAt:'2020-01-02'};
  mocks.fb.state.intensiveSessions=[first,second];
  const pending={...first,gist:'Unsaved draft',updatedAt:'2026-01-02'};
  mocks.recovery.set('one:intensive:part',{s1:pending});
  open('/listening/intensive/part?sentence=s2&review=sentence');
  const choice=await screen.findByRole('checkbox',{name:'Include this sentence in listening review'});
  const concurrent={...first,gist:'Newer saved note',updatedAt:'2026-01-03'};
  mocks.fb.stateRef.current={...mocks.fb.stateRef.current,intensiveSessions:[concurrent,second]};
  await userEvent.click(choice);
  await waitFor(()=>expect(choice).not.toBeChecked());
  expect(mocks.fb.stateRef.current.intensiveSessions.find((row)=>row.sentenceId==='s1')).toEqual(concurrent);
  expect(intensiveRecovery().s1).toEqual(pending);
});

it.each(['?review=sentence','?review=sentence&sentence=missing'])('invalid review scope does not fall back to another sentence: %s',async query=>{
  open('/listening/intensive/part'+query);
  expect(await screen.findByText('Sentence unavailable')).toBeInTheDocument();
  expect(screen.queryByRole('textbox',{name:'Sentence dictation'})).not.toBeInTheDocument();
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

it('a review link without saved practice offers an explicit practice entry',async()=>{
  open('/listening/intensive/part?review=sentence&sentence=s2');
  expect(await screen.findByText('Sentence review unavailable')).toBeInTheDocument();
  expect(screen.getByRole('link',{name:'Open intensive practice'})).toHaveAttribute('href',expect.stringContaining('/listening/intensive/part?sentence=s2&returnTo='));
  expect(screen.queryByRole('textbox',{name:'Sentence dictation'})).not.toBeInTheDocument();
});

it('completes shadowing and schedules only after a fresh blind replay, retaining a failed upload', async () => {
  const tracks = [{ stop: vi.fn() }];
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => tracks }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive'; mimeType = 'audio/webm';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) }); this.onstop?.(); }
  });
  mocks.putAudio.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
  const user = userEvent.setup(); open();
  await user.click(await screen.findByRole('button', { name: 'Play test sentence' }));
  await user.type(screen.getByRole('textbox', { name: 'Sentence dictation' }), 'The train leaves at nine');
  await user.click(screen.getByRole('button', { name: 'Compare with transcript' }));
  await user.click(screen.getByRole('button', { name: 'Record shadowing' }));
  await user.click(await screen.findByRole('button', { name: 'Stop recording' }));
  await user.click(await screen.findByRole('button', { name: 'Save shadowing recording' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Recording could not upload');
  expect(screen.getByText('Recording preview')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Save shadowing recording' }));
  await screen.findByText('Saved recording');
  expect(mocks.putAudio.mock.calls[0][0]).toBe(mocks.putAudio.mock.calls[1][0]);
  await user.click(screen.getByRole('button', { name: 'Hide transcript for blind re-listening' }));
  expect(screen.queryByRole('textbox', { name: 'Sentence dictation' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Dictate and compare' })).toHaveAttribute('href', '#intensive-player');
  await selectChoice(await screen.getByLabelText('Self rating'), '5 · Clear and fluent');
  await user.click(screen.getByRole('checkbox', { name: 'Add this sentence to listening review' }));
  await user.click(screen.getByRole('button', { name: 'Finish ongoing play' }));
  expect(screen.getByRole('button', { name: 'Finish practice' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Play test sentence' }));
  await user.click(screen.getByRole('button', { name: 'Finish practice' }));
  expect(await screen.findByText(/Next review:/)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Practice complete' })).toBeInTheDocument();
  const session = mocks.fb.stateRef.current.intensiveSessions[0];
  expect(session.stage).toBe(6);
  expect(session.shadowingAudioId).toBeTruthy();
  expect(session.nextReviewAt).toBeTruthy();
});

it('restarts full practice only after an explicit choice during a listening review', async () => {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] }) } });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive'; mimeType = 'audio/webm';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['audio'], { type: 'audio/webm' }) }); this.onstop?.(); }
  });
  const user = userEvent.setup({ delay: null });
  const { container } = render(<MemoryRouter initialEntries={['/?sentence=s1']}><IntensiveWorkbenchPage sectionId="part" /><RecallProbe /></MemoryRouter>);
  const sections = () => [...container.querySelectorAll<HTMLDetailsElement>('details.intensive-step')];
  const expectStep = async (step: number) => {
    await waitFor(() => expect(sections().map(section => section.open)).toEqual([1, 2, 3, 4].map(number => number === step)));
    expect(container.querySelector('.intensive-stages [aria-current="step"]')).toHaveTextContent(['Listen for the gist', 'Dictate and compare', 'Shadow and re-listen', 'Rate and finish'][step - 1]);
  };
  await user.click(await screen.findByRole('button', { name: 'Play test sentence' }));
  await user.type(screen.getByRole('textbox', { name: 'Sentence dictation' }), 'The train leaves at nine.');
  await user.click(screen.getByRole('button', { name: 'Compare with transcript' }));
  await expectStep(2);
  await user.click(screen.getByRole('button', { name: 'Continue to shadowing' }));
  await expectStep(3);
  await user.click(screen.getByRole('button', { name: 'Record shadowing' }));
  await user.click(await screen.findByRole('button', { name: 'Stop recording' }));
  await user.click(await screen.findByRole('button', { name: 'Save shadowing recording' }));
  await screen.findByText('Saved recording');
  await user.click(screen.getByRole('button', { name: 'Hide transcript for blind re-listening' }));
  await user.click(screen.getByRole('button', { name: 'Play test sentence' }));
  await selectChoice(screen.getByLabelText('Self rating'), '5 · Clear and fluent');
  await user.click(screen.getByRole('checkbox', { name: 'Add this sentence to listening review' }));
  await user.click(screen.getByRole('button', { name: 'Finish practice' }));
  expect(await screen.findByRole('heading', { name: 'Practice complete' })).toBeInTheDocument();
  const completed = structuredClone(mocks.fb.stateRef.current.intensiveSessions[0]);
  expect(completed.stage).toBe(6);
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(completed.nextReviewAt!) + 1);
  await user.click(screen.getByRole('button', { name: 'Revisit current sentence' }));
  await user.click(await screen.findByRole('button', { name: 'Start listening review' }));
  await user.click(screen.getByRole('button', { name: 'Play test sentence' }));
  await user.click(screen.getByText('Need more practice?'));
  await user.click(screen.getByRole('button', { name: 'Practise dictation and shadowing again' }));
  await expectStep(1);
  expect(sections()[0]).toHaveClass('is-current');
  expect(screen.getByLabelText('Main idea or situation')).toHaveValue('');
  expect(screen.getByLabelText('Sentence dictation')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Record shadowing' })).toBeDisabled();
  await waitFor(() => expect(intensiveRecovery().s1.reviewHistory![0]).toMatchObject({ completedAt: completed.completedAt, shadowingAudioId: completed.shadowingAudioId, dictationResult: completed.dictationResult }));
  await user.click(screen.getByRole('button', { name: 'Play test sentence' }));
  await expectStep(2);
  expect(sections()[1]).toHaveClass('is-current');
  await user.type(screen.getByLabelText('Sentence dictation'), 'The train leaves at nine.');
  await user.click(screen.getByRole('button', { name: 'Compare with transcript' }));
  await expectStep(2);
  expect(screen.getByRole('button', { name: 'Continue to shadowing' })).toBeInTheDocument();
});

it('allows silent shadowing opt-in in a quiet environment to advance Stage 3 and complete without microphone', async () => {
  const user = userEvent.setup({ delay: null });
  render(<MemoryRouter initialEntries={['/?sentence=s1']}><IntensiveWorkbenchPage sectionId="part" /></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: 'Play test sentence' }));
  await user.type(screen.getByRole('textbox', { name: 'Sentence dictation' }), 'The train leaves nine.');
  await user.click(screen.getByRole('button', { name: 'Compare with transcript' }));
  await user.click(screen.getByRole('button', { name: 'Continue to shadowing' }));

  const silentOptIn = screen.getByRole('checkbox', { name: /Quiet environment: mark shadowing complete silently/i });
  await user.click(silentOptIn);
  expect(silentOptIn).toBeChecked();

  await user.click(screen.getByRole('button', { name: 'Hide transcript for blind re-listening' }));
  await user.click(screen.getByRole('button', { name: 'Play test sentence' }));
  await selectChoice(screen.getByLabelText('Self rating'), '4 · Mostly clear');
  await user.click(screen.getByRole('button', { name: 'Finish practice' }));
  expect(await screen.findByRole('heading', { name: 'Practice complete' })).toBeInTheDocument();
  expect(mocks.fb.stateRef.current.intensiveSessions[0]).toMatchObject({
    stage: 6,
    silentShadowing: true,
  });
});

it('unchecking silent shadowing after hiding transcript exits blind mode without soft-locking Step 2 or Step 3', async () => {
  const user = userEvent.setup({ delay: null });
  render(<MemoryRouter initialEntries={['/?sentence=s1']}><IntensiveWorkbenchPage sectionId="part" /></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: 'Play test sentence' }));
  await user.type(screen.getByRole('textbox', { name: 'Sentence dictation' }), 'The train leaves nine.');
  await user.click(screen.getByRole('button', { name: 'Compare with transcript' }));
  await user.click(screen.getByRole('button', { name: 'Continue to shadowing' }));

  const silentOptIn = screen.getByRole('checkbox', { name: /Quiet environment: mark shadowing complete silently/i });
  await user.click(silentOptIn);
  expect(silentOptIn).toBeChecked();

  await user.click(screen.getByRole('button', { name: 'Hide transcript for blind re-listening' }));
  expect(screen.queryByRole('textbox', { name: 'Sentence dictation' })).not.toBeInTheDocument();

  await user.click(silentOptIn);
  expect(silentOptIn).not.toBeChecked();
  expect(screen.getByRole('textbox', { name: 'Sentence dictation' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Record shadowing' })).toBeEnabled();
  expect(silentOptIn).toBeEnabled();
});

it('Reset timing restores source A/B bounds and stays disabled until timing is modified', async () => {
  const user = userEvent.setup();
  open();
  await user.click(await screen.findByText('Correct sentence A/B timing'));
  const reset = screen.getByRole('button', { name: 'Reset timing' });
  expect(reset).toBeDisabled();

  const startInput = screen.getByLabelText('Sentence start seconds');
  const endInput = screen.getByLabelText('Sentence end seconds');
  expect(startInput).toHaveValue(0);
  expect(endInput).toHaveValue(3);

  fireEvent.change(startInput, { target: { value: '0.5' } });
  fireEvent.change(endInput, { target: { value: '3.5' } });
  expect(reset).toBeEnabled();

  await user.click(reset);
  expect(startInput).toHaveValue(0);
  expect(endInput).toHaveValue(3);
  expect(reset).toBeDisabled();
});

it('keeps last dictation comparison visible as stale while editing and blocks Finish until re-compared', async () => {
  const user = userEvent.setup({ delay: null });
  mocks.fb.state.intensiveSessions = [{
    ...createIntensiveSession('part', 's1'),
    stage: 4,
    listened: true,
    revealed: true,
    transcriptInput: 'The train leaves nine.',
    dictationResult: 'partial',
    shadowingAudioId: 'recording',
    blindReplayDone: true,
    selfRating: 5,
  }];
  const { container } = open();

  const finish = await screen.findByRole('button', { name: 'Finish practice' });
  expect(finish).toBeEnabled();
  expect(screen.getByRole('list', { name: 'Sentence completion checklist' })).toHaveTextContent('Dictation compared · Complete');

  // Open Step 2 and verify initial comparison is visible
  await user.click(screen.getByRole('heading', { name: 'Dictate and compare' }));
  expect(screen.getByText('at')).toHaveClass('dictation-missing');

  // Edit the dictation text without clicking Re-compare yet
  const dictation = screen.getByRole('textbox', { name: 'Sentence dictation' });
  await user.clear(dictation);
  await user.type(dictation, 'The train leaves at nine.');

  // Last comparison remains visible but marked stale, Finish is blocked, and button becomes Re-compare
  const comparison = container.querySelector('.dictation-comparison');
  expect(comparison).toBeInTheDocument();
  expect(comparison).toHaveClass('is-stale');
  expect(screen.getByText('Edited since last comparison — click Re-compare to update.')).toBeVisible();
  expect(screen.getByText('at')).toHaveClass('dictation-missing');
  expect(screen.getByRole('list', { name: 'Sentence completion checklist' })).toHaveTextContent('Dictation compared · Pending');
  expect(finish).toBeDisabled();

  const recompare = screen.getByRole('button', { name: 'Re-compare with transcript' });
  await user.click(recompare);
  expect(container.querySelector('.dictation-comparison')).not.toHaveClass('is-stale');
  expect(screen.queryByText('Edited since last comparison — click Re-compare to update.')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Compare with transcript' })).toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Sentence completion checklist' })).toHaveTextContent('Dictation compared · Complete');
  expect(finish).toBeEnabled();
});
