import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { emptyState, dateKey } from '../../domain';
import type { StudyPlan } from '../../domain/plans';
import type { StudyState } from '../../domain/state';
import { PlanningPage } from './PlanningPage';
const mocks=vi.hoisted(()=>({state:{} as StudyState,generate:vi.fn(),change:vi.fn(),start:vi.fn(),bulk:vi.fn(),rows:vi.fn(),errorCode:vi.fn<() => string | null>(()=>null),refresh:vi.fn(),toast:vi.fn()}));
vi.mock('../../context/FieldbookContext',()=>({useFieldbook:()=>({state:mocks.state,ensureUnifiedPlans:mocks.generate,changePlan:mocks.change,startPlan:mocks.start,saveBacklogPreview:mocks.bulk,ensurePlanningRows:mocks.rows,getPlanningErrorCode:mocks.errorCode,refreshPlanningState:mocks.refresh,toast:mocks.toast})}));
vi.mock('../../storage/examCatalog',()=>({loadExamCatalog:vi.fn().mockResolvedValue({sections:[],papers:[]}),loadExamSections:vi.fn().mockResolvedValue({sections:[]})}));
const makePlan=(patch: Partial<StudyPlan> & { id: string }): StudyPlan => ({
  dateKey: dateKey(new Date()),
  status: 'pending',
  skill: 'writing',
  kind: '1',
  title: patch.id,
  description: '',
  estimatedMinutes: 20,
  origin: 'automatic',
  schemaVersion: 2,
  generationKey: '',
  startedAt: null,
  completedAt: null,
  target: { type: 'question', skill: 'writing', questionId: 'q1', mode: 'overview' },
  completion: { type: 'attempt', description: '' },
  ...patch,
});
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(2026,9,17,12));mocks.state=emptyState();mocks.generate.mockReset().mockResolvedValue(true);mocks.change.mockReset().mockResolvedValue(true);mocks.start.mockReset().mockResolvedValue(true);mocks.bulk.mockReset().mockResolvedValue(true);mocks.toast.mockReset();mocks.state.plans=[makePlan({id:'task',dateKey:dateKey(new Date()),status:'pending',skill:'writing',title:'Chart',description:'Selected question',estimatedMinutes:20})];});
afterEach(()=>{cleanup();vi.useRealTimers();});
const mount=()=>render(<MemoryRouter><PlanningPage/></MemoryRouter>);
function PlanningAddress(){const location=useLocation();return <output aria-label="Planning address">{location.search+location.hash}</output>;}

test('an encoded task link opens its requirements, with access to all history',async()=>{
 mocks.state.plans=[{...mocks.state.plans[0],id:'review:1',status:'completed',target:{type:'question',skill:'writing',questionId:'question',mode:'overview'}},
   {...mocks.state.plans[0],id:'other',title:'Unrelated task',status:'completed'}];
 render(<MemoryRouter initialEntries={['/planning?view=task#task-review%3A1']}><PlanningPage/></MemoryRouter>);
 const task=await screen.findByRole('region',{name:'Linked task'});
 expect(within(task).getByRole('heading',{name:'Chart'})).toBeVisible();
 expect(within(task).getByText('Completed',{exact:true})).toBeVisible();
 expect(task.querySelector('.study-task-details')).toHaveAttribute('open');
 expect(screen.queryByRole('heading',{name:'Unrelated task'})).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Select this page'})).not.toBeInTheDocument();
 await userEvent.click(screen.getByRole('button',{name:/^History$/}));
 expect(screen.getByRole('heading',{name:'Unrelated task'})).toBeVisible();
});

test('a linked task retries failed direct reads without claiming the task was loaded',async()=>{
 mocks.rows.mockReset().mockRejectedValueOnce(new Error('Connection unavailable')).mockResolvedValueOnce({plans:[]});
 render(<MemoryRouter initialEntries={['/planning?view=task#task-unloaded']}><PlanningPage/></MemoryRouter>);
 expect(await screen.findByRole('alert')).toHaveTextContent('Connection unavailable');
 expect(screen.queryByRole('heading',{name:'Chart'})).not.toBeInTheDocument();
 await userEvent.click(screen.getByRole('button',{name:'Retry task'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('This task is unavailable.');
 expect(mocks.rows).toHaveBeenNthCalledWith(2,['unloaded']);
});

test('linked vocabulary requirements show the saved mode and completion condition',()=>{
 mocks.state.plans=[{...mocks.state.plans[0],skill:'vocabulary',kind:'vocabulary',target:{type:'vocabulary',mode:'due-review',assessmentMode:'definition',binding:'frozen',cards:[{entryId:'one',senseId:'sense'}]}}];
 render(<MemoryRouter initialEntries={['/planning?view=task#task-task']}><PlanningPage/></MemoryRouter>);
 const task=screen.getByRole('region',{name:'Linked task'});
 expect(task).toHaveTextContent('Meaning recall');
 expect(task).toHaveTextContent('Review · 1 prompt');
 expect(task).toHaveTextContent('submit an answer for every planned question');
});

test('returning to Schedule keeps its range even after the linked task was completed',async()=>{
 mocks.state.plans[0].status='completed';mocks.state.plans[0].dateKey='2026-10-25';
 render(<MemoryRouter initialEntries={['/planning?view=schedule&date=2026-10-24#task-task']}><PlanningPage/><PlanningAddress/></MemoryRouter>);
 expect(screen.getByRole('button',{name:/^Schedule$/})).toHaveAttribute('aria-pressed','true');
 expect(screen.getByRole('navigation',{name:'Schedule dates'})).toHaveTextContent('24 – 30 Oct 2026');
 expect(screen.getByRole('heading',{name:'Chart'})).toBeInTheDocument();
 await userEvent.click(screen.getByRole('button',{name:/^History$/}));
 expect(screen.getByLabelText('Planning address')).toHaveTextContent('view=history&date=2026-10-24');
 await userEvent.click(screen.getByRole('button',{name:/^Schedule$/}));
 expect(screen.getByRole('navigation',{name:'Schedule dates'})).toHaveTextContent('24 – 30 Oct 2026');
});

test('Planning stores tab and range changes in its returnable URL',async()=>{
 render(<MemoryRouter initialEntries={['/planning']}><PlanningPage/><PlanningAddress/></MemoryRouter>);
 await userEvent.click(screen.getByRole('button',{name:'Next week'}));
 expect(screen.getByLabelText('Planning address')).toHaveTextContent('date=2026-10-24');
 await userEvent.click(screen.getByRole('button',{name:/Waiting ·/}));
 expect(screen.getByLabelText('Planning address')).toHaveTextContent('view=waiting');
});

test('missing a wordbook explains allocation without reporting daily goal deficits',()=>{
 mocks.state.settings.planning={...mocks.state.settings.planning,newWordsPerDay:10};
 const {container}=mount();
 expect(screen.getByRole('link',{name:'Choose a wordbook'})).toHaveAttribute('href','/vocabulary/wordbooks');
 expect(container.querySelector('.study-day-stats')).not.toHaveTextContent('below daily goal');
 expect(container.querySelector('.study-day-stats')).toHaveTextContent('Choose a wordbook');
});

test('the range controls precede prompts and only the current range identifies today’s focus',async()=>{
 mocks.state.settings.planning={...mocks.state.settings.planning,newWordsPerDay:10};
 mount();
 const dates=screen.getByRole('navigation',{name:'Schedule dates'});
 const wordbook=screen.getByRole('link',{name:'Choose a wordbook'});
 const task=screen.getByRole('heading',{name:'Chart'}).closest('article')!;
 expect(dates.compareDocumentPosition(wordbook)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(dates.compareDocumentPosition(task)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(within(task).getByText("Today's focus")).toBeVisible();
 expect(screen.getAllByRole('button',{name:/^Start$/})).toHaveLength(1);
 await userEvent.click(within(dates).getByRole('button',{name:'Next week'}));
 expect(dates).toHaveTextContent('24 – 30 Oct 2026');
 expect(screen.queryByText(/next seven days|today's focus/i)).not.toBeInTheDocument();
 expect(screen.queryByRole('heading',{name:'Chart'})).not.toBeInTheDocument();
 await userEvent.click(within(dates).getByRole('button',{name:'Today'}));
 expect(screen.getByText("Today's focus")).toBeVisible();
});

test('future mobile days unfold without losing task actions and linked tasks start expanded',async()=>{
 vi.stubGlobal('matchMedia',()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
 try{
  mocks.state.plans.push({...mocks.state.plans[0],id:'tomorrow',dateKey:'2026-10-18',title:'Tomorrow task'});
  const {container}=mount();
  const day=container.querySelector('details.study-day')!;
  expect(day).not.toHaveAttribute('open');
  expect(screen.queryByRole('heading',{name:'Tomorrow task'})).not.toBeInTheDocument();
  await userEvent.click(day.querySelector('summary')!);
  expect(await screen.findByRole('heading',{name:'Tomorrow task'})).toBeVisible();
  cleanup();
  render(<MemoryRouter initialEntries={['/planning#task-tomorrow']}><PlanningPage/></MemoryRouter>);
  expect(await screen.findByRole('heading',{name:'Tomorrow task'})).toBeVisible();
 }finally{vi.unstubAllGlobals();}
});

test('Writing tasks name their skill and IELTS task while retaining custom titles', () => {
 mocks.state.plans=[
  {...mocks.state.plans[0],kind:'2',title:'Task 2 - Position and support'},
  {...mocks.state.plans[0],id:'task-one',kind:'1',title:'Task 1 - Chart overview'},
  {...mocks.state.plans[0],id:'custom',kind:'2',title:'My essay notes'},
 ];
 mount();
 expect(screen.getByRole('heading',{name:'Writing · Task 2 · Position and support'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'Writing · Task 1 · Chart overview'})).toBeInTheDocument();
 expect(screen.getByRole('heading',{name:'My essay notes'})).toBeInTheDocument();
});

test('day summary explains saved word selections and keeps configuration in Settings',async()=>{
 Object.assign(mocks.state.settings,{dailyMinutes:90,days:[1,2,3,4,5,6,7]});
 mocks.state.settings.planning.newWordsPerDay=15;
 mocks.state.settings.vocabulary.learningBatchSize=20;
 const vocabulary=makePlan({id:'partial-batch',dateKey:dateKey(new Date()),status:'pending',skill:'vocabulary',kind:'vocabulary',origin:'manual',title:'Vocabulary - Learn 10 words',estimatedMinutes:30,target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'definition',batchIndex:1,batchSize:10,cards:Array.from({length:7},(_,i)=>({entryId:`word-${i}`,senseId:'meaning'}))}});
 mocks.state.plans=[vocabulary,{...mocks.state.plans[0],status:'completed'},...['skipped','held','archived'].map(id=>({...mocks.state.plans[0],id,estimatedMinutes:100,...(id==='skipped'?{status:'skipped' as const}:id==='held'?{onHold:true}:{archivedAt:'2026-10-16T12:00:00Z'})}))];
 const {container}=mount();const day=within(container.querySelector<HTMLElement>('.study-day')!);
 const summary=day.getByLabelText('Daily plan summary');
 expect(summary).toHaveTextContent('Planned time50 / 90 min40 min free');
 expect(summary).toHaveTextContent('Completed20 min30 min remaining');
 expect(summary).toHaveTextContent('Planned new words7 / 158 below daily goal');
 expect(day.getByRole('heading',{name:'Vocabulary - Learn 7 words'})).toBeInTheDocument();
 expect(day.getByRole('button',{name:'Task actions: Vocabulary - Learn 7 words'})).toBeInTheDocument();
 expect(screen.queryByRole('link',{name:'Adjust vocabulary plan'})).not.toBeInTheDocument();
 expect(screen.queryByRole('link',{name:'Plan settings'})).not.toBeInTheDocument();
 await userEvent.click(day.getByText('Why 7 words?'));
 expect(day.getByText(/saved selection of 7 words/)).toBeVisible();
 expect(day.getByText(/up to 20 words per new batch/)).toBeVisible();
 await userEvent.click(day.getByRole('button',{name:'Task actions: Vocabulary - Learn 7 words'}));
 await userEvent.click(screen.getByRole('menuitem',{name:'Edit duration'}));
 expect(within(screen.getByRole('dialog')).getByText('Vocabulary - Learn 7 words')).toBeInTheDocument();
 expect(within(screen.getByRole('dialog')).queryByText('Vocabulary - Learn 10 words')).not.toBeInTheDocument();
});

test('manual rest-day tasks show extra time without a false new-word deficit',()=>{
 mocks.state.settings.days=[];
 const {container}=mount();const summary=within(container.querySelector<HTMLElement>('.study-day')!).getByLabelText('Daily plan summary');
 expect(summary).toHaveTextContent('Planned time20 / 0 min20 min extra');
 expect(summary).toHaveTextContent('No daily goal on rest days');
 expect(summary).not.toHaveTextContent(/below daily goal/);
});

test('a zero new-word goal is presented as paused automatic learning',()=>{
 mocks.state.settings.days=[1,2,3,4,5,6,7];mocks.state.settings.planning.newWordsPerDay=0;
 const {container}=mount();const summary=within(container.querySelector<HTMLElement>('.study-day')!).getByLabelText('Daily plan summary');
 expect(summary).toHaveTextContent('Automatic learning paused');
 expect(summary).not.toHaveTextContent(/below daily goal/);
});
async function taskAction(name: string){
  await userEvent.click(screen.getByRole('button',{name:'Task actions: Chart'}));
  await userEvent.click(screen.getByRole('menuitem',{name}));
}
test('calendar includes seven days, rest days and overdue tasks',async()=>{
  mocks.state.plans.push({...mocks.state.plans[0],id:'overdue',dateKey:'2020-01-01',title:'Old task'});
  const {container}=mount();expect(container.querySelectorAll('.study-day')).toHaveLength(7);
  expect(await screen.findAllByText('Rest day')).toHaveLength(1);expect(await screen.findAllByText(/^No tasks yet ·/)).toHaveLength(5);await userEvent.click(screen.getByRole('button',{name:/Waiting ·/}));expect(screen.getByRole('heading',{name:'Old task'})).toBeInTheDocument();
});
test('the settings shortcut opens waiting tasks directly',async()=>{
  mocks.state.plans.push({...mocks.state.plans[0],id:'waiting',dateKey:'2020-01-01',title:'Waiting task'});
  render(<MemoryRouter initialEntries={['/planning?view=waiting']}><PlanningPage/></MemoryRouter>);
  expect(await screen.findByRole('heading',{name:'Waiting task'})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Waiting · 1'})).toHaveAttribute('aria-pressed','true');
  expect(screen.queryByRole('navigation',{name:'Schedule dates'})).not.toBeInTheDocument();
});
test.each([
  ['2026-10-17','17 – 23 Oct 2026','24 – 30 Oct 2026','10 – 16 Oct 2026'],
  ['2026-10-28','28 Oct – 3 Nov 2026','4 – 10 Nov 2026','21 – 27 Oct 2026'],
  ['2026-12-28','28 Dec 2026 – 3 Jan 2027','4 – 10 Jan 2027','21 – 27 Dec 2026'],
])('week navigation preserves seven-day ranges around %s',async(date,initial,next,previous)=>{
  vi.setSystemTime(new Date(`${date}T12:00:00`));
  mocks.state.plans[0].dateKey=date;
  const {container}=mount();
  const navigation=within(screen.getByRole('navigation',{name:'Schedule dates'}));
  expect(navigation.getByText(initial)).toBeInTheDocument();
  await userEvent.click(navigation.getByRole('button',{name:'Next week'}));
  expect(navigation.getByText(next)).toBeInTheDocument();
  expect(container.querySelectorAll('.study-day')).toHaveLength(7);
  expect(screen.queryByRole('heading',{name:'Chart'})).not.toBeInTheDocument();
  await userEvent.click(navigation.getByRole('button',{name:'Today'}));
  expect(navigation.getByText(initial)).toBeInTheDocument();
  expect(screen.getByRole('heading',{name:'Chart'})).toBeInTheDocument();
  await userEvent.click(navigation.getByRole('button',{name:'Previous week'}));
  expect(navigation.getByText(previous)).toBeInTheDocument();
  await userEvent.click(navigation.getByRole('button',{name:'Next week'}));
  expect(navigation.getByText(initial)).toBeInTheDocument();
});
test('replace and reschedule save explicit actions',async()=>{
  mount();await taskAction('Replace task');
  await userEvent.click(screen.getByRole('combobox',{name:'Skill'}));
  await userEvent.click(screen.getByRole('option',{name:'Listening'}));
  await waitFor(()=>expect(within(screen.getByRole('dialog')).getByRole('button',{name:'Replace task'})).toBeEnabled());
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Replace task'}));
  expect(mocks.change).toHaveBeenCalledWith('task',expect.objectContaining({type:'replace',skill:'listening',practice:'recommended',estimatedMinutes:20}),{onError:expect.any(Function)});
  await taskAction('Reschedule task');
  const dialog=screen.getByRole('dialog');expect(within(dialog).getByLabelText('Study date')).toHaveValue(dateKey(new Date()));
  await userEvent.click(within(dialog).getByRole('button',{name:'Move task'}));expect(mocks.change).toHaveBeenLastCalledWith('task',{type:'reschedule',dateKey:dateKey(new Date()),allowOverBudget:false},{onError:expect.any(Function)});
});
test('the date field saves its chosen date and cannot change during saving',async()=>{
  let finish!: (value: boolean) => void; mocks.change.mockImplementationOnce(()=>new Promise<boolean>(resolve=>{finish=resolve;}));
  mount();await taskAction('Reschedule task');
  fireEvent.change(screen.getByLabelText('Study date'),{target:{value:dateKey(new Date())}});
  await userEvent.click(screen.getByRole('button',{name:'Move task'}));
  expect(screen.getByLabelText('Study date')).toBeDisabled();
  expect(screen.getByRole('button',{name:'Close dialog'})).toBeDisabled();
  expect(mocks.change).toHaveBeenCalledWith('task',{type:'reschedule',dateKey:dateKey(new Date()),allowOverBudget:false},{onError:expect.any(Function)});
  await act(async()=>finish(true));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
test('skill selection stays disabled while its replacement saves',async()=>{
  let finish!: (value: boolean) => void; mocks.change.mockImplementationOnce(()=>new Promise<boolean>(resolve=>{finish=resolve;}));
  mount();await taskAction('Replace task');
  await userEvent.click(screen.getByRole('combobox',{name:'Skill'}));
  await userEvent.click(screen.getByRole('option',{name:'Speaking'}));
  await userEvent.click(screen.getByRole('combobox',{name:'Practice type'}));
  await userEvent.click(screen.getByRole('option',{name:'Speaking mock'}));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Replace task'}));
  expect(screen.getByRole('combobox',{name:'Skill'})).toBeDisabled();
  expect(mocks.change).toHaveBeenCalledWith('task',expect.objectContaining({type:'replace',skill:'speaking',practice:'speaking-mock',estimatedMinutes:15}),{onError:expect.any(Function)});
  await act(async()=>finish(true));
});
test('skip and restore preserve explicit tasks',async()=>{
  const view=mount();await taskAction('Skip task');expect(mocks.change).toHaveBeenCalledWith('task',{type:'skip'},{onError:expect.any(Function)});
  mocks.state.plans[0].status='skipped';view.rerender(<MemoryRouter><PlanningPage/></MemoryRouter>);
  await userEvent.click(screen.getByRole('button',{name:/^History$/}));await userEvent.click(screen.getByRole('button',{name:'Restore task'}));await userEvent.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Restore task'}));expect(mocks.change).toHaveBeenLastCalledWith('task',expect.objectContaining({type:'restore'}),{onError:expect.any(Function)});
});
test('failed edit stays open and keeps the selected date for retry',async()=>{
  mocks.change.mockResolvedValueOnce(false);mount();await taskAction('Reschedule task');
  await userEvent.click(screen.getByRole('button',{name:'Move task'}));expect(await screen.findByRole('alert')).toHaveTextContent('Your task could not be saved');
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

test('the page has no link back to Today, and only the week navigation offers a Today button',()=>{
 mount();
 expect(screen.queryByRole('link',{name:/Today/})).not.toBeInTheDocument();
 expect(within(screen.getByRole('navigation',{name:'Schedule dates'})).getByRole('button',{name:'Today'})).toBeInTheDocument();
 expect(screen.getAllByRole('button',{name:'Add task'})).toHaveLength(7);
});

test('each day exposes creation and shows its budget before saving a manual task',async()=>{
 mount();await userEvent.click(screen.getAllByRole('button',{name:'Add task'})[0]);
 const dialog=screen.getByRole('dialog',{name:'Add task'});
 expect(within(dialog).getByRole('spinbutton',{name:'Task minutes'})).toBeInTheDocument();
 expect(within(dialog).getByText(/Daily budget/)).toBeInTheDocument();
 expect(within(dialog).getByRole('checkbox',{name:/Keep extra/})).toBeInTheDocument();
 expect(within(dialog).getByRole('button',{name:'Add task'})).toBeInTheDocument();
 expect(within(dialog).queryByRole('button',{name:'Save change'})).not.toBeInTheDocument();
});

test('a legacy task without an estimate says so and adds no planned time',()=>{
 mocks.state.plans=[makePlan({id:'legacy',kind:'1',dateKey:dateKey(new Date()),status:'pending',title:'Legacy chart',estimatedMinutes:0})];
 delete (mocks.state.plans[0] as Partial<StudyPlan>).estimatedMinutes;
 const {container}=mount();const day=within(container.querySelector<HTMLElement>('.study-day')!);
 const task=container.querySelector<HTMLElement>('#task-legacy')!;
 expect(task).toHaveTextContent('No time estimate');
 expect(task.querySelector('.study-skill')).toHaveTextContent(/^writing$/);
 expect(day.getByLabelText('Daily plan summary')).toHaveTextContent(/^Planned time0 \//);
 expect(task).toHaveTextContent("Today's focus");
});

test('a rescheduled task reads Moved from Mon 12 Oct and keeps its details closed',()=>{
 Object.assign(mocks.state.plans[0],{originalDateKey:'2026-10-12',origin:'manual',completion:{type:'attempt',description:'Save a response for this question.'}});
 const {container}=mount();const task=container.querySelector<HTMLElement>('#task-task')!;
 expect(task).toHaveTextContent('Moved from Mon 12 Oct');
 expect(task).toHaveTextContent('Added by you');
 expect(task).not.toHaveTextContent(/Originally|Rescheduled to|System arranged|User arranged/);
 const details=task.querySelector<HTMLElement>('details.study-task-details')!;
 expect(details).not.toHaveAttribute('open');
 expect(within(details).getByText('Details')).toBeInTheDocument();
 expect(details).toHaveTextContent('Done when Save a response for this question.');
});

test('listening task details explain that completion and accuracy are separate for existing plans',()=>{
 Object.assign(mocks.state.plans[0],{skill:'listening',kind:'listening-practice',target:{type:'section',skill:'listening',sectionId:'part',mode:'practice'},completion:{description:'Submit the selected section.'}});
 const {container}=mount();
 expect(container.querySelector('#task-task .study-completion-condition')).toHaveTextContent('Submit and save');
 expect(container.querySelector('#task-task .study-completion-condition')).toHaveTextContent('Accuracy is tracked separately');
});

test('planned task retains a stable focus anchor for practice returns',async()=>{
  const view=mount();await screen.findAllByRole('button',{name:'Start'});
  expect(view.container.querySelector('#task-task')).toHaveAttribute('tabindex','-1');
});

test('a stale task start requires refreshing and a separate decision to start', async () => {
  const user = userEvent.setup();
  mocks.start.mockResolvedValueOnce(false);
  mocks.errorCode.mockReturnValueOnce('PLANNING_CONFLICT');
  mocks.refresh.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(mocks.state);
  mount();
  await user.click(await screen.findByRole('button', { name: 'Start' }));
  await user.click(await screen.findByRole('button', { name: 'Refresh plan' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Refresh failed');
  await user.click(screen.getByRole('button', { name: 'Refresh plan' }));
  expect(mocks.start).toHaveBeenCalledTimes(1);
  await user.click(await screen.findByRole('button', { name: 'Start' }));
  expect(mocks.start).toHaveBeenCalledTimes(2);
});

test('waiting list preserves a stale selection, refreshes and re-previews before saving', async () => {
  const user = userEvent.setup();
  const old = makePlan({id:'old',dateKey:'2020-01-01',title:'Old pending'});
  mocks.state.plans.push(old);
  mocks.bulk.mockResolvedValueOnce(false);
  mocks.errorCode.mockReturnValueOnce('PLANNING_CONFLICT');
  mocks.refresh.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ...mocks.state, plans: [{ ...old, estimatedMinutes: 18, title: 'Saved update' }] });
  mount();
  await user.click(screen.getByRole('button',{name:/Waiting ·/}));
  await user.click(screen.getByRole('checkbox',{name:'Select Old pending'}));
  await user.click(screen.getByRole('button',{name:'Preview skip'}));
  await user.click(await screen.findByRole('button',{name:'Save task changes'}));
  await user.click(await screen.findByRole('button',{name:'Refresh preview'}));
  expect(screen.getByRole('dialog')).toHaveTextContent('Old pending');
  await user.click(screen.getByRole('button',{name:'Refresh preview'}));
  expect(screen.getByRole('dialog')).toHaveTextContent('Saved update');
  expect(mocks.bulk).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button',{name:'Save task changes'}));
  expect(mocks.bulk.mock.calls[1][0].plans[0]).toMatchObject({id:'old',estimatedMinutes:18,status:'skipped'});
});

test('waiting selection protects started tasks and keeps failed bulk saves retryable',async()=>{
 mocks.state.plans.push(makePlan({id:'old',dateKey:'2020-01-01',status:'pending',skill:'writing',kind:'1',title:'Old pending',estimatedMinutes:20}),makePlan({id:'started',dateKey:'2020-01-02',status:'in_progress',startedAt:'2020-01-02',skill:'writing',kind:'1',title:'Old started',estimatedMinutes:20}));
 mount();await userEvent.click(screen.getByRole('button',{name:/Waiting ·/}));
 expect(screen.getByRole('checkbox',{name:'Select Old pending'})).not.toBeChecked();
 expect(screen.getByRole('checkbox',{name:'Select Old started'})).toBeDisabled();
 await userEvent.click(screen.getByRole('button',{name:'Select this page'}));
 await userEvent.click(screen.getByRole('button',{name:'Preview skip'}));
 expect(screen.getByRole('dialog',{name:'Review task changes'})).toHaveTextContent('Old pending');
 expect(screen.getByRole('dialog')).toHaveAccessibleDescription('1 selected task · 0 related schedule changes.');
 mocks.bulk.mockResolvedValueOnce(false);await userEvent.click(screen.getByRole('button',{name:'Save task changes'}));expect(await screen.findByRole('alert')).toHaveTextContent(/could not be saved/i);
 await userEvent.click(screen.getByRole('button',{name:'Save task changes'}));expect(mocks.bulk).toHaveBeenCalledTimes(2);
});

test('automatic replan preview distinguishes selected tasks from related schedule changes',async()=>{
 Object.assign(mocks.state.settings,{dailyMinutes:30,days:[1,2,3,4,5,6,7],skills:['writing'],planning:{...mocks.state.settings.planning,vocabularyMode:'ratio',vocabularyPercent:0,newWordsPerDay:0,carryoverPercent:30}});
 mocks.state.plans=[makePlan({id:'study-2026-10-17-slot-1',dateKey:'2026-10-17',status:'pending',origin:'automatic',schemaVersion:2,skill:'writing',kind:'1',title:'Original automatic work',estimatedMinutes:30}),makePlan({id:'waiting',dateKey:'2026-10-16',status:'pending',origin:'manual',skill:'writing',kind:'1',title:'Selected waiting work',estimatedMinutes:6,target:{type:'question',skill:'writing',questionId:'q1',mode:'overview'}})];
 mount();await userEvent.click(screen.getByRole('button',{name:/Waiting ·/}));
 await userEvent.click(screen.getByRole('checkbox',{name:'Select Selected waiting work'}));
 await userEvent.click(screen.getByRole('button',{name:'Preview automatic replan'}));
 const dialog=screen.getByRole('dialog',{name:'Review task changes'});
 expect(within(dialog).getAllByText('Selected task')).toHaveLength(1);
 expect(within(dialog).getAllByText('Related schedule change').length).toBeGreaterThan(0);
 expect(dialog).toHaveAccessibleDescription(/^1 selected task · .* Tasks that cannot fit remain waiting\.$/);
 expect(dialog).not.toHaveTextContent('Unarchiving');
  expect(dialog).toHaveTextContent('30 → 24 min');
  expect(dialog).toHaveTextContent('Scheduled using the current study budget and progress.');
});

test('history keeps skipped identities and restores only through an explicit dated action',async()=>{
 mocks.state.plans.push(makePlan({id:'skipped-old',dateKey:'2020-01-01',status:'skipped',skipReason:'bulk-skip',skill:'writing',title:'Skipped old task',estimatedMinutes:20}));
 mount();await userEvent.click(screen.getByRole('button',{name:/^History$/}));
 expect(screen.getByRole('heading',{name:'Skipped old task'})).toBeInTheDocument();
 await userEvent.click(screen.getByRole('button',{name:'Restore task'}));expect(screen.getByRole('dialog',{name:'Restore task'})).toBeInTheDocument();
});

test('skipped tasks leave the daily schedule and remain restorable in history',async()=>{
 mocks.state.plans.push({...mocks.state.plans[0],id:'skip-today',status:'skipped',skipReason:'user-skipped',title:'Skipped vocabulary fragment'});
 mount();
 expect(screen.queryByRole('heading',{name:'Skipped vocabulary fragment'})).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Restore task'})).not.toBeInTheDocument();
 await userEvent.click(screen.getByRole('button',{name:/^History$/}));
 expect(screen.getByRole('heading',{name:'Skipped vocabulary fragment'})).toBeInTheDocument();
 expect(screen.getByRole('button',{name:'Restore task'})).toBeInTheDocument();
});

test('replanned learning is a system decision with its original selection in history',async()=>{
 mocks.state.plans.push({...mocks.state.plans[0],id:'replanned',status:'skipped',origin:'automatic',skipReason:'replanned-learning',title:'Old learning selection'});
 mount();
 await userEvent.click(screen.getByRole('button',{name:/^History$/}));
 await userEvent.click(screen.getByRole('combobox',{name:'Status'}));
 await userEvent.click(screen.getByRole('option',{name:'Skipped by you'}));
 expect(screen.queryByRole('heading',{name:'Old learning selection'})).not.toBeInTheDocument();
 await userEvent.click(screen.getByRole('combobox',{name:'Status'}));
 await userEvent.click(screen.getByRole('option',{name:'System handled'}));
 expect(screen.getByRole('heading',{name:'Old learning selection'})).toBeInTheDocument();
 await userEvent.click(screen.getByText('Details'));
 expect(screen.getByText('Unstarted words returned to the current daily learning plan')).toBeVisible();
});

test('history pagination locates a deep link and separates user skips from system handling',async()=>{
  mocks.state.plans=Array.from({length:25},(_,index)=>makePlan({id:`history-${index}`,dateKey:`2020-01-${String(index+1).padStart(2,'0')}`,status:'skipped',skipReason:index===24?'no-longer-due':'user-skipped',skill:'vocabulary',title:`History item ${index}`,estimatedMinutes:1}));
  render(<MemoryRouter initialEntries={['/planning#task-history-0']}><PlanningPage/></MemoryRouter>);
  expect(await screen.findByRole('heading',{name:'History item 0'})).toBeInTheDocument();
  expect(screen.getByText(/Page 2 of 2/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('combobox',{name:'Status'}));
  await userEvent.click(screen.getByRole('option',{name:'Skipped by you'}));
  expect(screen.queryByRole('heading',{name:'History item 24'})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('combobox',{name:'Status'}));
  await userEvent.click(screen.getByRole('option',{name:'System handled'}));
  expect(screen.getByRole('heading',{name:'History item 24'})).toBeInTheDocument();
});

test('waiting distinguishes this-page selection from all filtered tasks before a bulk preview',async()=>{
  mocks.state.plans=Array.from({length:25},(_,index)=>makePlan({id:`waiting-${index}`,dateKey:'2020-01-01',status:'pending',origin:'manual',skill:'writing',kind:'1',title:`Waiting item ${index}`,estimatedMinutes:5}));
  mount();await userEvent.click(screen.getByRole('button',{name:/Waiting ·/}));
  await userEvent.click(screen.getByRole('button',{name:'Select this page'}));
  expect(screen.getAllByRole('checkbox',{checked:true})).toHaveLength(20);
  await userEvent.click(screen.getByRole('button',{name:'Select all filtered results'}));
  await userEvent.click(screen.getByRole('button',{name:'Preview hold'}));
  expect(screen.getByRole('dialog')).toHaveTextContent('25 selected tasks · 0 related schedule changes');
  expect(mocks.bulk).not.toHaveBeenCalled();
});

test('system-handled history excludes archived tasks and still offers an explicit archive filter',async()=>{
  mocks.state.plans=[
    makePlan({id:'visible',dateKey:'2020-01-01',status:'skipped',skipReason:'no-longer-due',origin:'automatic',skill:'vocabulary',title:'Current decision',estimatedMinutes:1}),
    makePlan({id:'archived',dateKey:'2020-01-01',status:'skipped',skipReason:'no-longer-due',origin:'automatic',archivedAt:'2020-02-01T00:00:00Z',skill:'vocabulary',title:'Archived decision',estimatedMinutes:1}),
  ];
  mount();await userEvent.click(screen.getByRole('button',{name:/^History$/}));
  await userEvent.click(screen.getByRole('combobox',{name:'Status'}));
  await userEvent.click(screen.getByRole('option',{name:'System handled'}));
  expect(screen.getByRole('heading',{name:'Current decision'})).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Archived decision'})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('combobox',{name:'Status'}));
  await userEvent.click(screen.getByRole('option',{name:'Archived'}));
  expect(screen.getByRole('heading',{name:'Archived decision'})).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Current decision'})).not.toBeInTheDocument();
});

test('resuming a held task over budget offers Keep extra minutes override and retries with allowOverBudget', async () => {
  mocks.state.plans = [{
    ...mocks.state.plans[0],
    id: 'held-task',
    title: 'Held chart',
    onHold: true,
    estimatedMinutes: 45,
  }];
  mocks.change
    .mockImplementationOnce(async (_id, _action, opts) => {
      opts?.onError?.('Resuming this task exceeds the daily budget by 15 minutes.');
      return false;
    })
    .mockResolvedValueOnce(true);

  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole('button', { name: /Waiting · 1/ }));
  await user.click(screen.getByRole('button', { name: 'Task actions: Held chart' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Return to schedule' }));

  const keepButton = await screen.findByRole('button', { name: 'Keep extra 15 minutes' });
  await user.click(keepButton);
  expect(mocks.change).toHaveBeenNthCalledWith(2, 'held-task', { type: 'resume', allowOverBudget: true }, { onError: expect.any(Function) });
});

test('TaskEditor preserves vocabulary due-review and learning-batch modes when opened on an existing vocabulary task', async () => {
  const today = dateKey(new Date());
  mocks.state.plans = [
    makePlan({
      id: 'vocab-due',
      dateKey: today,
      status: 'pending',
      skill: 'vocabulary',
      kind: 'vocabulary',
      title: 'Vocabulary · Review due words',
      estimatedMinutes: 5,
      target: { type: 'vocabulary', mode: 'due-review', assessmentMode: 'dictation', binding: 'dynamic', cards: [] },
    }),
    makePlan({
      id: 'vocab-batch',
      dateKey: today,
      status: 'pending',
      skill: 'vocabulary',
      kind: 'vocabulary',
      title: 'Vocabulary · Learn batch',
      estimatedMinutes: 10,
      target: { type: 'vocabulary', mode: 'learning-batch', assessmentMode: 'definition', batchSize: 10, cards: [] },
    }),
  ];

  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole('button', { name: 'Task actions: Vocabulary · Review due words' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Replace task' }));
  const dialog1 = screen.getByRole('dialog', { name: 'Replace task' });
  expect(within(dialog1).getByRole('combobox', { name: 'Practice type' })).toHaveTextContent('Recall due words');
  await user.click(within(dialog1).getByRole('button', { name: 'Cancel' }));

  await user.click(screen.getByRole('button', { name: 'Task actions: Vocabulary - Learn up to 10 words' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Replace task' }));
  const dialog2 = screen.getByRole('dialog', { name: 'Replace task' });
  expect(within(dialog2).getByRole('combobox', { name: 'Practice type' })).toHaveTextContent('Learn and assess a batch');
});

test('bulkWaiting post-save shows an expanded ScheduleChanges summary with dates, duration, and reason', async () => {
  mocks.state.plans = [
    makePlan({ id: 'old-pending', dateKey: '2020-01-01', status: 'pending', skill: 'writing', kind: '1', title: 'Old pending', estimatedMinutes: 20 }),
  ];
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole('button', { name: /Waiting · 1/ }));
  await user.click(screen.getByRole('button', { name: 'Select this page' }));
  await user.click(screen.getByRole('button', { name: 'Preview skip' }));
  await user.click(screen.getByRole('button', { name: 'Save task changes' }));

  const savedRegion = await screen.findByRole('region', { name: 'Saved task changes' });
  const details = savedRegion.querySelector('details');
  expect(details).toHaveAttribute('open');
  expect(savedRegion).toHaveTextContent('See schedule changes');
  expect(savedRegion).toHaveTextContent('Old pending');
  expect(savedRegion).toHaveTextContent('Skipped');
  expect(savedRegion).toHaveTextContent('20 min');
});

test('foldable schedule days render no heading inside summary and avoid duplicate day h3 elements', () => {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  mocks.state.plans = [
    makePlan({ id: 'future-plan', dateKey: tomorrow, status: 'pending', skill: 'writing', kind: '2', title: 'Tomorrow essay', estimatedMinutes: 40 }),
  ];
  const { container } = mount();
  const summaries = container.querySelectorAll('details.study-day > summary');
  expect(summaries.length).toBeGreaterThan(0);
  summaries.forEach(summary => {
    expect(summary.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
  });
  const futureDay = container.querySelector('details.study-day')!;
  expect(futureDay.querySelectorAll('h3')).toHaveLength(1);
});

test('typed PLANNING_CONFLICT error triggers refresh recovery while OFFLINE hides conflict refresh', async () => {
  mocks.errorCode.mockReset();
  mocks.generate.mockResolvedValueOnce(false);
  mocks.errorCode.mockReturnValueOnce('OFFLINE');
  const view = mount();
  await screen.findByRole('button', { name: 'Retry plan' });
  expect(screen.queryByRole('button', { name: /Refresh/i })).not.toBeInTheDocument();
  view.unmount();

  mocks.generate.mockResolvedValueOnce(false);
  mocks.errorCode.mockReturnValue('PLANNING_CONFLICT');
  mocks.refresh.mockResolvedValue({ plans: mocks.state.plans, settings: mocks.state.settings });
  render(<MemoryRouter><PlanningPage /></MemoryRouter>);
  await screen.findByRole('button', { name: 'Retry plan' });
  expect(screen.getByRole('alert')).toBeInTheDocument();
});

test('a conflicting edit survives a changed date and duration and cannot overwrite a different target', async () => {
  const user = userEvent.setup();
  mocks.change.mockResolvedValueOnce(false);
  mocks.errorCode.mockReturnValueOnce('PLANNING_CONFLICT');
  mocks.refresh.mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(async () => {
    const task = mocks.state.plans[0];
    mocks.state = { ...mocks.state, plans: [{ ...task, dateKey:'2026-10-18', estimatedMinutes: 30, title: 'Changed', target: { ...task.target, questionId: 'q2' } as StudyPlan['target'] }] };
    return mocks.state;
  });
  mount();
  await user.click(screen.getByRole('button', { name: 'Task actions: Chart' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Edit duration' }));
  const minutes = screen.getByRole('spinbutton', { name: 'Task minutes' });
  fireEvent.change(minutes, { target: { value: '12' } });
  await user.click(screen.getByRole('button', { name: 'Save duration' }));
  await user.click(await screen.findByRole('button', { name: 'Refresh plan' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Refresh failed');
  await user.click(screen.getByRole('button', { name: 'Refresh plan' }));
  expect(await screen.findByText(/Saved task · Changed/)).toHaveTextContent('2026-10-18 · 30 min');
  expect(minutes).toHaveValue(12);
  expect(screen.getByRole('button', { name: 'Save duration' })).toBeDisabled();
  expect(mocks.change).toHaveBeenCalledTimes(1);
});

test('skipping an in_progress task requires confirmation and successful skip offers Undo toast that restores or reports failure', async () => {
  mocks.state.plans = [{
    ...mocks.state.plans[0],
    id: 'in-prog',
    status: 'in_progress',
    title: 'Active essay',
  }];
  const user = userEvent.setup();
  mount();

  await user.click(screen.getByRole('button', { name: 'Task actions: Active essay' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Skip task' }));

  const confirmDialog = await screen.findByRole('dialog', { name: 'Skip this in-progress task?' });
  expect(mocks.change).not.toHaveBeenCalled();

  await user.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }));
  expect(mocks.change).not.toHaveBeenCalled();

  await user.click(screen.getByRole('button', { name: 'Task actions: Active essay' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Skip task' }));
  const confirmDialog2 = await screen.findByRole('dialog', { name: 'Skip this in-progress task?' });
  await user.click(within(confirmDialog2).getByRole('button', { name: 'Skip task' }));

  await waitFor(() => expect(mocks.change).toHaveBeenCalledWith('in-prog', { type: 'skip' }, { onError: expect.any(Function) }));
  expect(mocks.toast).toHaveBeenCalledWith('Task skipped.', {
    action: { label: 'Undo', onAction: expect.any(Function) },
  });

  // Trigger Undo -> succeeds.
  const undoAction = mocks.toast.mock.calls[0][1].action.onAction;
  mocks.toast.mockClear();
  await act(async () => { undoAction(); });
  expect(mocks.change).toHaveBeenLastCalledWith('in-prog', { type: 'restore' }, { onError: expect.any(Function) });

  // Trigger Undo when restore fails (e.g. over budget) -> surfaces error via toast.
  mocks.change.mockImplementationOnce(async (_id, _action, opts) => {
    opts?.onError?.('Resuming this task exceeds the daily budget by 10 minutes.');
    return false;
  });
  mocks.toast.mockClear();
  await act(async () => { undoAction(); });
  await waitFor(() => {
    expect(mocks.toast).toHaveBeenCalledWith('Resuming this task exceeds the daily budget by 10 minutes.');
  });
});
