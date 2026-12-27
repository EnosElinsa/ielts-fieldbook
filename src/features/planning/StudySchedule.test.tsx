import {act,cleanup,fireEvent,renderHook} from '@testing-library/react';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {emptyState} from '../../domain';
import type { StudyPlan } from '../../domain/plans';
import type { Attempt, StudyState } from '../../domain/state';
import { normalizeVocabularyPreferences } from '../../domain/vocabulary/preferences';
import type { VocabularySessionRecord } from '../../domain/vocabulary/session';
import {useStudySchedule} from './StudySchedule';
function makePlan(patch: Partial<StudyPlan> & {id: string}): StudyPlan {
  return {
    dateKey: '2026-10-19', skill: 'writing', kind: '1', title: patch.id, description: '',
    estimatedMinutes: 10, origin: 'automatic', status: 'pending', schemaVersion: 2, generationKey: '',
    startedAt: null, completedAt: null, target: { type: 'question', skill: 'writing', questionId: 'q1', mode: 'overview' },
    completion: { type: 'attempt', description: '' }, ...patch,
  };
}
function makeVocabSession(patch: Partial<VocabularySessionRecord> & {id: string}): VocabularySessionRecord {
  return {
    mode: 'dictation', status: 'submitted', startedAt: '2026-10-19T11:50:00Z', submittedAt: '2026-10-19T12:00:00Z',
    preferences: normalizeVocabularyPreferences({}), filter: {}, summary: { total: 0, correct: 0, incorrect: 0, pending: 0 },
    results: [], entryIds: [], reviewIds: [], updatedAt: '2026-10-19T12:00:00Z', ...patch,
  };
}
function makeAttempt(patch: Partial<Attempt> & {id: string; date: string}): Attempt {
  return {
    planDate: patch.date, questionId: 'q1', name: 'Draft', type: '1', words: 0,
    essay: '', focus: '', next: '', attemptKind: 'targeted', parentSessionId: null, assessmentId: null,
    skill: 'writing', part: '', notes: '', practiceMode: 'full', targetErrorIds: [], ...patch,
  };
}
const mocks=vi.hoisted(()=>({state:{} as StudyState,refresh:vi.fn()}));
vi.mock('../../context/FieldbookContext',()=>({useFieldbook:()=>({state:mocks.state,ensureUnifiedPlans:mocks.refresh})}));
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date(2026,9,19,23,59,59));mocks.state=emptyState();mocks.refresh.mockReset().mockResolvedValue(true);});
afterEach(()=>{cleanup();vi.useRealTimers();});
test('local midnight and foreground return refresh a mounted schedule and clean up listeners',async()=>{
 const view=renderHook(()=>useStudySchedule());await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(1);
 await act(async()=>{await vi.advanceTimersByTimeAsync(1001);});expect(mocks.refresh).toHaveBeenCalledTimes(2);
 await act(async()=>{fireEvent.focus(window);});expect(mocks.refresh).toHaveBeenCalledTimes(3);
 view.unmount();fireEvent.focus(window);await vi.advanceTimersByTimeAsync(86400000);expect(mocks.refresh).toHaveBeenCalledTimes(3);
});
test('refreshes a mounted schedule when a sentence listening review becomes due',async()=>{
 vi.setSystemTime(new Date(2026,9,19,12));
 const completedAt=new Date(2026,9,18,12).toISOString();
 mocks.state.planningEvidence=[{id:'intensiveSessions',rows:[
   {id:'opted-out',completedAt,reviewEnabled:false,nextReviewAt:new Date(2026,9,19,12,0,0,500).toISOString()},
   {id:'sentence',completedAt,dictationResult:'wrong',nextReviewAt:new Date(2026,9,19,12,0,1).toISOString()},
 ]}];
 renderHook(()=>useStudySchedule());await act(async()=>{});
 await act(async()=>{await vi.advanceTimersByTimeAsync(999);});expect(mocks.refresh).toHaveBeenCalledTimes(1);
 await act(async()=>{await vi.advanceTimersByTimeAsync(1);});expect(mocks.refresh).toHaveBeenCalledTimes(2);
 expect(mocks.state.intensiveSessions).toEqual([]);
});
test('successful submissions and explicit edits refresh once; automatic generated rows do not loop',async()=>{
 const view=renderHook(()=>useStudySchedule());await act(async()=>{});
 mocks.state={...mocks.state,vocabularySessions:[makeVocabSession({id:'s',status:'submitted',submittedAt:'2026-10-19T12:00:00Z'})]};view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(2);
 mocks.state={...mocks.state,plans:[makePlan({id:'automatic',status:'pending',origin:'automatic'})]};view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(2);
 mocks.state={...mocks.state,plans:[makePlan({id:'manual',status:'pending',origin:'manual',manuallyEditedAt:'now'})]};view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(3);
 view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(3);
 mocks.state={...mocks.state,settings:{...mocks.state.settings,dailyMinutes:45}};view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(4);
});

test('activity committed while a refresh is saving schedules a follow-up instead of losing the trigger',async()=>{
 let finish!: (value: boolean) => void;mocks.refresh.mockImplementationOnce(()=>new Promise<boolean>(resolve=>{finish=resolve;}));
 const view=renderHook(()=>useStudySchedule());await act(async()=>{});
 mocks.state={...mocks.state,sessions:[makeAttempt({id:'saved',date:'2026-10-19'})]};view.rerender();
 expect(mocks.refresh).toHaveBeenCalledTimes(1);
 await act(async()=>{finish(true);});expect(mocks.refresh).toHaveBeenCalledTimes(2);
});

test('a failed resource read clears updating and a deliberate retry can recover',async()=>{
 mocks.refresh.mockRejectedValueOnce(new Error('Loading took too long. Check your connection and retry.'));
 const view=renderHook(()=>useStudySchedule());await act(async()=>{});
 expect(view.result.current.saving).toBe(false);
 expect(view.result.current.error).toMatch(/took too long/);
 await act(async()=>{await view.result.current.refresh();});
 expect(view.result.current.saving).toBe(false);
 expect(view.result.current.error).toBe('');
 expect(mocks.refresh).toHaveBeenCalledTimes(2);
});

test('duplicate foreground events share a refresh without requeueing identical work',async()=>{
 renderHook(()=>useStudySchedule());await act(async()=>{});
 let finish!: (value: boolean) => void;mocks.refresh.mockImplementationOnce(()=>new Promise<boolean>(resolve=>{finish=resolve;}));
 await act(async()=>{fireEvent(document,new Event('visibilitychange'));fireEvent.focus(window);});
 expect(mocks.refresh).toHaveBeenCalledTimes(2);
 await act(async()=>{finish(true);});
 expect(mocks.refresh).toHaveBeenCalledTimes(2);
});

test('Phase 4 M4: focus and visibility return respects 30s cooldown when no day or review boundary crossed, and avoids clock thrash',async()=>{
 vi.setSystemTime(new Date(2026,9,19,12,0,0));
 const view=renderHook(()=>useStudySchedule());await act(async()=>{});
 expect(mocks.refresh).toHaveBeenCalledTimes(1);
 const initialClock=view.result.current.clock;

 // First foreground return runs and establishes the cooldown window.
 await act(async()=>{fireEvent.focus(window);});
 expect(mocks.refresh).toHaveBeenCalledTimes(2);

 // Focus/visibility within 30s (same minute & no boundary) must not refresh or update clock.
 await act(async()=>{await vi.advanceTimersByTimeAsync(10000);});
 await act(async()=>{fireEvent(document,new Event('visibilitychange'));fireEvent.focus(window);});
 expect(mocks.refresh).toHaveBeenCalledTimes(2);
 expect(view.result.current.clock).toBe(initialClock);

 // After >= 30s cooldown elapses, foreground return refreshes again.
 await act(async()=>{await vi.advanceTimersByTimeAsync(25000);});
 await act(async()=>{fireEvent.focus(window);});
 expect(mocks.refresh).toHaveBeenCalledTimes(3);
});

test('unrelated renders keep a stable time and a card becoming due wakes the count without saving plans', async () => {
  vi.setSystemTime(new Date(2026, 9, 19, 12));
  const due = new Date(Date.now() + 501);
  mocks.state.vocabularyStates = [{ cards: { definition: { due } } } as StudyState['vocabularyStates'][number]];
  const view = renderHook(() => useStudySchedule());
  await act(async () => {});
  const at = view.result.current.now;
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  view.rerender();
  expect(view.result.current.now).toBe(at);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(view.result.current.now).toEqual(due);
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
});
