import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { PlannedReviewList, ReviewStartButton, ScheduleVocabularyReview } from './VocabularyReviewPlanning';
import type { VocabularyPracticeController } from './useVocabularyPracticeController';

const mocks=vi.hoisted(()=>({changePlan:vi.fn(),state:{plans:[] as unknown[]}}));
vi.mock('../../context/FieldbookContext', () => ({useFieldbook: () => ({changePlan:mocks.changePlan,state:mocks.state})}));
vi.mock('../planning/StudySchedule', () => ({TaskStartButton: () => <button type="button">Start planned task</button>}));
afterEach(()=>{cleanup();mocks.state.plans=[];vi.useRealTimers();});

test('a later review cannot push an available task out of the two ready slots', () => {
 vi.useFakeTimers();
 vi.setSystemTime(new Date(2026, 11, 29, 9));
 const target = {type:'vocabulary',mode:'due-review',assessmentMode:'dictation',binding:'dynamic'};
 const plan={skill:'vocabulary',status:'pending',estimatedMinutes:10,dateKey:'2026-12-29',target};
 mocks.state.plans=[
   {...plan,id:'later',title:'Afternoon',target:{...target,reviewAvailableAt:new Date(2026,11,29,9,1).toISOString()}},
   {...plan,id:'first',title:'First'}, {...plan,id:'second',title:'Second'},
 ];
 render(<PlannedReviewList/>);
 expect(screen.getByText('Second')).toBeVisible();
 expect(screen.getByText('2 ready today')).toBeVisible();
 expect(screen.getByText('Afternoon')).not.toBeVisible();
 act(()=>vi.advanceTimersByTime(60_010));
 expect(screen.getByText('3 ready today')).toBeVisible();
 expect(screen.getByText('Afternoon')).toBeVisible();
});

test('future planned reviews stay available without pushing the current review down the page',async()=>{
 const plan={skill:'vocabulary',status:'pending',estimatedMinutes:10,target:{type:'vocabulary',mode:'due-review',assessmentMode:'dictation',binding:'dynamic'}};
 mocks.state.plans=[{...plan,id:'today',title:'Due today',dateKey:'2000-01-01'}, {...plan,id:'future',title:'Future review',dateKey:'2099-01-01'}];
 render(<PlannedReviewList/>);
 expect(screen.getByRole('heading',{name:'Due today'})).toBeVisible();
 expect(screen.getByText('Future review')).not.toBeVisible();
 await userEvent.click(screen.getByText('Upcoming reviews · 1'));
 expect(screen.getByRole('heading',{name:'Future review'})).toBeVisible();
 expect(screen.getAllByRole('button',{name:'Start planned task'})).toHaveLength(2);
 mocks.state.plans=[];
});

test('scheduled review saves the date and word selection, locking both while saving',async()=>{
  let finish:(value:boolean)=>void=()=>{};
  mocks.changePlan.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const controller={mode:'dictation',dueOnly:false,wrongOnly:false,filter:{},customCardIds:null,queue:[{entryId:'word',senseId:'meaning'}],preferences:{sessionSize:10,order:'source'}} as unknown as VocabularyPracticeController;
  render(<ScheduleVocabularyReview controller={controller}/>);
  await userEvent.click(screen.getByRole('button',{name:'Arrange for a date'}));
  const today=new Date(),chosen=new Date(today.getFullYear(),today.getMonth(),today.getDate()===1?2:1);
  const chosenDate=`${chosen.getFullYear()}-${String(chosen.getMonth()+1).padStart(2,'0')}-${String(chosen.getDate()).padStart(2,'0')}`;
  const dateField=screen.getByLabelText('Study date');
  expect(dateField).toHaveAttribute('placeholder','YYYY-MM-DD');
  fireEvent.change(dateField,{target:{value:chosenDate}});
  expect(dateField).toHaveValue(chosenDate);
  expect(dateField).toBeValid();
  await userEvent.click(screen.getByRole('combobox',{name:'Word selection'}));
  await userEvent.click(screen.getByRole('option',{name:'Keep this exact question list'}));
  await userEvent.click(screen.getByRole('button',{name:'Save review task'}));
  expect(dateField).toBeDisabled();
  expect(dateField).toHaveValue(chosenDate);
  expect(screen.getByRole('combobox',{name:'Word selection'})).toBeDisabled();
  expect(mocks.changePlan).toHaveBeenCalledWith(null,expect.objectContaining({binding:'frozen',cards:[{entryId:'word',senseId:'meaning'}],dateKey:chosenDate}),{onError:expect.any(Function)});
  finish(true);
  expect(await screen.findByRole('status')).toHaveTextContent('Review task saved.');
});

test('choosing a planned task closes the matching dialog when its route becomes active', async () => {
  const controller = {
    planRequested:false,study:false,mode:'dictation',dueOnly:true,wrongOnly:false,filter:{},
    queue:[{entryId:'word',senseId:'meaning'}],catalogReady:true,localDrafts:{ready:true},begin:vi.fn(),
    state:{plans:[{id:'plan',kind:'vocabulary',title:'Planned recall',status:'pending',estimatedMinutes:12,target:{type:'vocabulary',mode:'due-review',assessmentMode:'dictation',binding:'frozen',cards:[{entryId:'word',senseId:'meaning'}]}}]},
  } as unknown as VocabularyPracticeController;
  const view=render(<ReviewStartButton controller={controller} disabled={false} label="Start session"/>);
  fireEvent.click(screen.getByRole('button',{name:'Start session'}));
  const dialog=screen.getByRole('dialog',{name:'Link to a planned review?'});
  expect(dialog).toBeVisible();
  expect(dialog).toHaveClass('modal-workbench');
  expect(dialog).toHaveTextContent('1 fixed questions · 12 min');
  expect(dialog).not.toHaveTextContent('12 questions');
  expect(screen.getByRole('button',{name:'Close dialog'})).toBeInTheDocument();
  view.rerender(<ReviewStartButton controller={{...controller,planRequested:true}} disabled={false} label="Start session"/>);
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'Link to a planned review?'})).not.toBeInTheDocument());
  expect(controller.begin).not.toHaveBeenCalled();
});
