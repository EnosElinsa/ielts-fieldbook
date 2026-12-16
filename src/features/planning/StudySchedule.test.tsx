// @ts-nocheck
import {act,cleanup,fireEvent,renderHook} from '@testing-library/react';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {emptyState} from '../../domain';
import {useStudySchedule} from './StudySchedule';
const mocks=vi.hoisted(()=>({state:null,refresh:vi.fn()}));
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
 mocks.state={...mocks.state,vocabularySessions:[{id:'s',status:'submitted',submittedAt:'2026-10-19T12:00:00Z'}]};view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(2);
 mocks.state={...mocks.state,plans:[{id:'automatic',status:'pending',origin:'automatic'}]};view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(2);
 mocks.state={...mocks.state,plans:[{id:'manual',status:'pending',origin:'manual',manuallyEditedAt:'now'}]};view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(3);
 view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(3);
 mocks.state={...mocks.state,settings:{...mocks.state.settings,dailyMinutes:45}};view.rerender();await act(async()=>{});expect(mocks.refresh).toHaveBeenCalledTimes(4);
});

test('activity committed while a refresh is saving schedules a follow-up instead of losing the trigger',async()=>{
 let finish;mocks.refresh.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
 const view=renderHook(()=>useStudySchedule());await act(async()=>{});
 mocks.state={...mocks.state,sessions:[{id:'saved',date:'2026-10-19'}]};view.rerender();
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
 const view=renderHook(()=>useStudySchedule());await act(async()=>{});
 let finish;mocks.refresh.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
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
