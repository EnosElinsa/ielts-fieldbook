import { selectChoice } from '../../../tests/selectChoice';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { IntensiveReviewCycle, IntensiveSession } from '../../domain/exam/types';
import { IntensiveWorkbenchPage } from './IntensiveWorkbenchPage';
import { createIntensiveSession } from '../../domain/exam/intensive';

type MockAudioState = {
  intensiveSessions: IntensiveSession[];
};

type MockAudioFieldbook = {
  state: MockAudioState;
  stateRef: { current: MockAudioState };
  setState: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
};

const mocks=vi.hoisted(()=>({owner:'one',fb:null as unknown as MockAudioFieldbook,recovery:new Map<string, unknown>(),events:{} as Record<string,(...args:unknown[])=>void>,create:vi.fn(),putAudio:vi.fn(),pending:vi.fn()}));
vi.mock('../../context/FieldbookContext',()=>({useFieldbook:()=>mocks.fb}));
vi.mock('../../storage/remote',()=>({accountId:()=>mocks.owner}));
vi.mock('../../storage/examCatalog',async importOriginal=>({...await importOriginal<typeof import('../../storage/examCatalog')>(),loadExamSections:async()=>({schemaVersion:1,papers:[],questions:[],passages:[],sections:[{id:'part',paperId:'paper',skill:'listening',part:1,title:'Journey',status:'ready',questionTypes:[],questionCount:0,provenance:{sourceUrl:'https://example.org',sourceVersion:'1',contentHash:'hash',fetchedAt:'2026-01-01',authorization:'owned'},assetId:'audio',sentences:[{id:'s1',text:'The train leaves at nine.',start:0,end:3},{id:'s2',text:'Please bring your ticket.',start:3,end:6}]}],assets:[{id:'audio'}]}),resolveExamAsset:async()=>'/audio.mp3'}));
vi.mock('../../storage/examRecovery',()=>({readExamRecovery:(owner:string,key:string)=>mocks.recovery.get(`${owner}:${key}`),readExamRecoveries:(owner:string,scope:string)=>[...mocks.recovery].filter(([key])=>key===`${owner}:${scope}`||key.startsWith(`${owner}:${scope}:`)).map(([,data])=>structuredClone(data)),writeExamRecovery:(owner:string,key:string,data:unknown)=>mocks.recovery.set(`${owner}:${key}`,structuredClone(data)),clearExamRecovery:(owner:string,key:string)=>mocks.recovery.delete(`${owner}:${key}`)}));
vi.mock('../../storage/audio',()=>({putAudio:mocks.putAudio,getAudio:async()=>null}));
vi.mock('../../storage/pendingAudio',()=>({readPendingAudio:async()=>null,writePendingAudio:mocks.pending,deletePendingAudio:async()=>true}));
// Browser audio/recording APIs are the external boundary; IntensiveAudio stays real.
vi.mock('wavesurfer.js',()=>({default:{create:mocks.create}}));
vi.mock('../../components/SessionAudioPlayer',()=>({RecordingPlayer:()=> <p>Recording preview</p>,SessionAudioPlayer:()=> <p>Saved recording</p>}));
const open=()=>render(<MemoryRouter><IntensiveWorkbenchPage sectionId="part"/></MemoryRouter>);
beforeEach(()=>{
  mocks.owner='one';mocks.recovery.clear();mocks.events={};mocks.pending.mockReset().mockResolvedValue(true);mocks.putAudio.mockReset().mockResolvedValue(undefined);
  const state: MockAudioState = {intensiveSessions:[]};mocks.fb={state,stateRef:{current:state},setState:vi.fn((next:MockAudioState)=>{mocks.fb.state=next;}),persistNow:vi.fn(async(draft:MockAudioState)=>{mocks.fb.state=draft;mocks.fb.stateRef.current=draft;return true;})};
  mocks.create.mockReset().mockImplementation(()=>({on:(name:string,handler:(...args:unknown[])=>void)=>{mocks.events[name]=handler;},load:vi.fn(async()=>{mocks.events.ready?.(20);}),destroy:vi.fn(),getDuration:()=>20,setOptions:vi.fn(),setPlaybackRate:vi.fn(),isSeeking:()=>false,setTime:vi.fn((seconds:number)=>{mocks.events.seeking?.(seconds);mocks.events.timeupdate?.(seconds);}),pause:vi.fn(()=>mocks.events.pause?.()),play:vi.fn(async()=>{mocks.events.play?.();})}));
  const tracks=[{stop:vi.fn()}];Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:vi.fn().mockResolvedValue({getTracks:()=>tracks})}});
  vi.stubGlobal('MediaRecorder',class {state='inactive';mimeType='audio/webm';ondataavailable:((event:{data:Blob})=>void)|null=null;onstop:(()=>void)|null=null;start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['actual chunks'],{type:'audio/webm'})});this.onstop?.();}});
  const NativeURL=globalThis.URL;vi.stubGlobal('URL',class extends NativeURL {static createObjectURL(){return 'blob:shadowing';}static revokeObjectURL(){}});
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});

it('short review uses a full fresh audio pass, retries failed saves and preserves practice evidence', async () => {
  const previous = { ...createIntensiveSession('part', 's1', '2020-01-01'), stage: 6, completedAt: '2020-01-01', nextReviewAt: '2020-01-02', dictationResult: 'partial' as const, transcriptInput: 'Saved dictation', shadowingAudioId: 'saved-audio', selfRating: 4 as const };
  mocks.fb.state.intensiveSessions = [previous];
  mocks.fb.persistNow.mockResolvedValueOnce(false);
  const user = userEvent.setup(); open();
  await user.click(await screen.findByRole('button', { name: 'Start listening review' }));
  const rating = screen.getByRole('combobox', { name: 'How much did you understand?' });
  const save = screen.getByRole('button', { name: 'Save review and schedule next' });
  expect(rating).toBeDisabled(); expect(save).toBeDisabled();
  await user.click(await screen.findByRole('button', { name: 'Play audio' }));
  act(() => { mocks.events.timeupdate(1); mocks.events.pause(); mocks.events.timeupdate(3); });
  expect(rating).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Replay sentence' }));
  act(() => { mocks.events.timeupdate(1); mocks.events.timeupdate(2); mocks.events.timeupdate(3); });
  expect(rating).toBeEnabled();
  await selectChoice(rating, '5 · Clear and fluent');
  await user.click(save);
  expect((await screen.findAllByRole('alert')).map(row => row.textContent).join(' ')).toContain('kept on this device');
  expect(screen.queryByText('Review saved')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Retry saving review' }));
  expect(await screen.findByText('Review saved')).toBeInTheDocument();
  const saved = mocks.fb.stateRef.current.intensiveSessions[0];
  expect(saved).toMatchObject({ completedAt: previous.completedAt, transcriptInput: previous.transcriptInput, shadowingAudioId: previous.shadowingAudioId, selfRating: 4, dictationResult: 'partial' });
  expect(saved.listeningReviews).toHaveLength(1);
  expect(saved.listeningReviews![0].selfRating).toBe(5);
});
async function prepareShadowing(user:ReturnType<typeof userEvent.setup>){
  await user.click(await screen.findByRole('button',{name:'Replay sentence'}));
  act(()=>{mocks.events.timeupdate(1);mocks.events.timeupdate(2);mocks.events.timeupdate(3);});
  await user.type(screen.getByRole('textbox',{name:'Sentence dictation'}),'The train leaves at nine.');
  await user.click(screen.getByRole('button',{name:'Compare with transcript'}));
  await user.click(screen.getByRole('button',{name:'Record shadowing'}));
  await user.click(await screen.findByRole('button',{name:'Stop recording'}));
  await user.click(await screen.findByRole('button',{name:'Save shadowing recording'}));
  await screen.findByText('Saved recording');
}
it('step three plays the original with the same player and completes a correct sentence without automatic review',async()=>{
  const user=userEvent.setup();open();await prepareShadowing(user);
  const createCount=mocks.create.mock.calls.length;
  await user.click(screen.getByRole('button',{name:'Play original blind'}));
  expect(screen.queryByRole('textbox',{name:'Sentence dictation'})).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Main idea or situation')).not.toBeInTheDocument();
  expect(mocks.create).toHaveBeenCalledTimes(createCount);
  await selectChoice(await screen.getByLabelText('Self rating'), '5 · Clear and fluent');
  const finish=screen.getByRole('button',{name:'Finish practice'});expect(finish).toBeDisabled();
  act(()=>{mocks.events.timeupdate(1);mocks.events.timeupdate(2);});expect(finish).toBeDisabled();
  act(()=>mocks.events.timeupdate(3));expect(finish).toBeEnabled();
  await user.click(finish);expect(await screen.findByRole('heading',{name:'Practice complete'})).toBeInTheDocument();
  const completed=mocks.fb.stateRef.current.intensiveSessions[0];expect(completed.stage).toBe(6);expect(completed.shadowingAudioId).toMatch(/^intensive-/);expect(completed.completedAt).toBeTruthy();expect(completed.nextReviewAt).toBeUndefined();
});
it('a paused or sought blind replay cannot finish, but a fresh complete replay can',async()=>{
  const user=userEvent.setup();open();await prepareShadowing(user);await selectChoice(await screen.getByLabelText('Self rating'), '5 · Clear and fluent');
  await user.click(screen.getByRole('button',{name:'Play original blind'}));
  act(()=>{mocks.events.timeupdate(1);mocks.events.pause();mocks.events.play();mocks.events.timeupdate(3);});
  expect(screen.getByRole('button',{name:'Finish practice'})).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Play original blind'}));
  act(()=>{mocks.events.seeking(3);mocks.events.timeupdate(3);});expect(screen.getByRole('button',{name:'Finish practice'})).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Play original blind'}));
  act(()=>{mocks.events.timeupdate(1);mocks.events.timeupdate(2);mocks.events.timeupdate(3);});expect(screen.getByRole('button',{name:'Finish practice'})).toBeEnabled();
});
it('switching sentences during delayed microphone permission stops the old stream and does not record into the new sentence',async()=>{
  let allow!: (stream: { getTracks: () => Array<{ stop: () => void }> }) => void;const stop=vi.fn();const start=vi.fn();
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:vi.fn(()=>new Promise(resolve=>{allow=resolve;}))}});
  vi.stubGlobal('MediaRecorder',class {start=start;});
  const user=userEvent.setup();open();await user.click(await screen.findByRole('button',{name:'Replay sentence'}));act(()=>mocks.events.timeupdate(3));
  await user.type(screen.getByLabelText('Sentence dictation'),'The train leaves at nine');await user.click(screen.getByRole('button',{name:'Compare with transcript'}));
  await user.click(screen.getByRole('button',{name:'Record shadowing'}));
  expect(screen.getByRole('button',{name:'Opening microphone…'})).toBeDisabled();
  await selectChoice(await screen.findByLabelText('Jump to sentence'), 'Sentence 2');
  await act(async()=>allow({getTracks:()=>[{stop}]}));
  await waitFor(()=>expect(stop).toHaveBeenCalled());expect(start).not.toHaveBeenCalled();expect(mocks.pending).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox',{name:'Sentence dictation'})).toHaveValue('');expect(screen.getByRole('button',{name:'Record shadowing'})).toBeDisabled();
});
it('retains a pending shadowing recording when replacement is cancelled and records again only after confirmation',async()=>{
  const user=userEvent.setup();open();await user.click(await screen.findByRole('button',{name:'Replay sentence'}));act(()=>mocks.events.timeupdate(3));
  await user.type(screen.getByLabelText('Sentence dictation'),'The train leaves at nine');await user.click(screen.getByRole('button',{name:'Compare with transcript'}));
  await user.click(screen.getByRole('button',{name:'Record shadowing'}));await user.click(await screen.findByRole('button',{name:'Stop recording'}));
  await user.click(screen.getByRole('button',{name:'Record shadowing'}));
  const dialog=screen.getByRole('dialog',{name:'Replace pending shadowing recording?'});
  expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
  await user.click(within(dialog).getByRole('button',{name:'Cancel'}));expect(screen.getByText('Recording preview')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Save shadowing recording'})).toBeEnabled();
  await user.click(screen.getByRole('button',{name:'Record shadowing'}));await user.click(screen.getByRole('button',{name:'Record again'}));
  expect(await screen.findByRole('button',{name:'Stop recording'})).toBeEnabled();expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2);
});

it('defers mounting SessionAudioPlayer for previous completed cycles until the disclosure opens', async () => {
  mocks.fb.state.intensiveSessions = [{
    ...createIntensiveSession('part', 's1', '2026-01-01'),
    stage: 3,
    listened: true,
    revealed: true,
    dictationResult: 'partial',
    transcriptInput: 'The train leaves at nine.',
    reviewHistory: [{
      completedAt: '2026-01-01T10:00:00Z',
      dictationResult: 'wrong',
      selfRating: 3,
      shadowingAudioId: 'cycle-audio-1',
      errorReasons: [],
      errorNote: '',
    } as unknown as IntensiveReviewCycle],
  }];
  const user = userEvent.setup();
  open();
  const summary = await screen.findByText('Previous completed cycles');
  expect(screen.queryByText('Saved recording')).not.toBeInTheDocument();
  await user.click(summary);
  expect(await screen.findByText('Saved recording')).toBeInTheDocument();
});
