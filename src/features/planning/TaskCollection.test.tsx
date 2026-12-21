import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { emptyState } from '../../domain';
import { TaskCollection } from './TaskCollection';
import type { StudyPlan } from '../../domain/plans';
import '@testing-library/jest-dom/vitest';

type PlanningHistoryPageResult = {
  plans: StudyPlan[];
  total: number;
  offset: number;
  ids: string[] | null;
  targetArchived?: boolean;
};

type MockTaskFieldbook = {
  state: ReturnType<typeof emptyState> & { plans: StudyPlan[] };
  saveStatus: string;
  plansRevision?: number;
  loadPlanningHistoryPage?: Mock<(options: { offset?: number; targetId?: string; allIds?: boolean; status?: string; origin?: string; from?: string; to?: string }) => Promise<PlanningHistoryPageResult>>;
  ensurePlanningRows: ReturnType<typeof vi.fn>;
  saveBacklogPreview: ReturnType<typeof vi.fn>;
  refreshPlanningState: ReturnType<typeof vi.fn>;
};

const mocks=vi.hoisted(()=>({fb:null as unknown as MockTaskFieldbook}));
vi.mock('../../context/FieldbookContext',()=>({useFieldbook:()=>mocks.fb}));
vi.mock('../vocabulary/vocabularyNavigation',()=>({useVocabularyPosition:()=>{}}));
afterEach(()=>{cleanup();vi.useRealTimers();});
beforeEach(()=>{
  vi.setSystemTime(new Date('2026-10-21T12:00:00'));
  const state={...emptyState(),plans:[] as StudyPlan[]};
  state.plans=Array.from({length:25},(_,i)=>({id:`history-${i}`,title:`Historical task ${i}`,description:'Historical review',dateKey:'2000-01-01',kind:'vocabulary',skill:'vocabulary',status:'skipped',origin:'manual',estimatedMinutes:2,target:{type:'vocabulary',mode:'due-review',assessmentMode:'dictation',binding:'dynamic',cards:[]},completion:{type:'assessment',description:'Submit every answer.'},schemaVersion:2,generationKey:`history-${i}`,startedAt:null,completedAt:null}));
  mocks.fb={state,saveStatus:'saved',loadPlanningHistoryPage:vi.fn(async options=>{
    const offset=options.targetId==='history-24'?20:options.offset||0;
    return {plans:options.allIds?[]:state.plans.slice(offset,offset+20),total:25,offset,ids:options.allIds?state.plans.map(plan=>plan.id):null};
  }),ensurePlanningRows:vi.fn(async()=>state),saveBacklogPreview:vi.fn(async()=>true),refreshPlanningState:vi.fn(async()=>{})};
});
function mount(path='/planning'){
  return render(<MemoryRouter initialEntries={[path]}><TaskCollection tasks={mocks.fb.state.plans} kind="history" renderTask={plan=><article>{plan.title}</article>}/></MemoryRouter>);
}
function chooseDate(field:string,date:string){
  const value = date ? new Date(date).toLocaleDateString('en-CA') : '';
  fireEvent.change(screen.getByLabelText(field), {target:{value}});
}

test('history filters use the themed popup and keyboard changes clear task selection',async()=>{
  mount();await screen.findByText('Historical task 0');
  await userEvent.click(screen.getByRole('button',{name:'Select this page'}));
  const source=screen.getByRole('combobox',{name:'Source'});source.focus();
  await userEvent.keyboard('{ArrowDown}');
  expect(screen.getByRole('listbox',{name:'Source'})).toBeVisible();
  await userEvent.keyboard('{ArrowDown}{Enter}');
  await waitFor(()=>expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenLastCalledWith(expect.objectContaining({origin:'automatic',offset:0})));
  expect(screen.getByText('0 selected · 25 matching tasks')).toBeInTheDocument();
  await waitFor(()=>expect(source).toHaveFocus());
});

test('an empty Waiting list shows a clear state without filters, batch actions or pagination',()=>{
  render(<MemoryRouter><TaskCollection tasks={[]} kind="waiting" renderTask={plan=><article>{plan.title}</article>}/></MemoryRouter>);
  expect(screen.getByRole('heading',{name:'All caught up'})).toBeInTheDocument();
  expect(screen.queryByRole('group',{name:'Filter tasks'})).not.toBeInTheDocument();
  expect(screen.queryByRole('group',{name:'Batch task actions'})).not.toBeInTheDocument();
  expect(screen.queryByRole('navigation',{name:'waiting pages'})).not.toBeInTheDocument();
});

test('Waiting reveals scheduling and status actions only after an eligible task is selected',async()=>{
  const task={...mocks.fb.state.plans[0],status:'pending' as const};
  render(<MemoryRouter><TaskCollection tasks={[task]} kind="waiting" renderTask={plan=><article>{plan.title}</article>}/></MemoryRouter>);
  expect(screen.queryByRole('button',{name:'Preview automatic replan'})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('checkbox',{name:`Select ${task.title}`}));
  expect(screen.getByRole('button',{name:'Preview automatic replan'})).toBeEnabled();
  expect(screen.getByRole('button',{name:'Preview hold'})).toBeEnabled();
  await userEvent.click(screen.getByRole('button',{name:'Clear selection'}));
  expect(screen.queryByRole('button',{name:'Preview automatic replan'})).not.toBeInTheDocument();
});

test('an empty filtered Waiting list retains the filters so Reset can restore its tasks',async()=>{
  const task={...mocks.fb.state.plans[0],status:'pending' as const};
  render(<MemoryRouter><TaskCollection tasks={[task]} kind="waiting" renderTask={plan=><article>{plan.title}</article>}/></MemoryRouter>);
  await userEvent.click(screen.getByRole('combobox',{name:'Source'}));
  await userEvent.click(screen.getByRole('option',{name:'System arranged'}));
  expect(screen.getByRole('heading',{name:'No tasks match these filters'})).toBeInTheDocument();
  expect(screen.queryByRole('group',{name:'Batch task actions'})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button',{name:'Reset filters'}));
  expect(screen.getByText(task.title)).toBeInTheDocument();
  expect(screen.getByRole('group',{name:'Batch task actions'})).toBeInTheDocument();
});

test('history keeps the archive filter reachable when every task is archived',async()=>{
  mocks.fb.loadPlanningHistoryPage=undefined;
  const task={...mocks.fb.state.plans[0],archivedAt:'2026-10-20T12:00:00Z'};
  render(<MemoryRouter><TaskCollection tasks={[task]} kind="history" renderTask={plan=><article>{plan.title}</article>}/></MemoryRouter>);
  await userEvent.click(screen.getByRole('combobox',{name:'Status'}));
  await userEvent.click(screen.getByRole('option',{name:'Archived'}));
  expect(screen.getByText(task.title)).toBeInTheDocument();
});
test('server-paged history keeps page selection separate from all filtered results and previews the full selection',async()=>{
  mount();await screen.findByText('Historical task 0');expect(screen.queryByText('Historical task 24')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Select this page'}));expect(screen.getByText('20 selected · 25 matching tasks')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Next page'}));await screen.findByText('Historical task 24');
  expect(screen.getByText('Page 2 of 2 · 25 tasks · 20 per page')).toBeInTheDocument();
  expect(screen.getByText('20 selected · 25 matching tasks')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Select all filtered results'}));
  await screen.findByText('25 selected · 25 matching tasks');
  expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenCalledWith(expect.objectContaining({allIds:true}));
  fireEvent.click(screen.getByRole('button',{name:'Preview archive'}));
  await screen.findByRole('dialog');expect(mocks.fb.ensurePlanningRows.mock.calls[0][0]).toHaveLength(25);
  expect(screen.getByText(/25 selected tasks/)).toBeInTheDocument();expect(mocks.fb.saveBacklogPreview).not.toHaveBeenCalled();
});
test('a historical deep link asks the server for its page and changing filters clears the selection',async()=>{
  mount('/planning#task-history-24');await screen.findByText('Historical task 24');
  expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenCalledWith(expect.objectContaining({targetId:'history-24'}));
  fireEvent.click(screen.getByRole('button',{name:'Select this page'}));expect(screen.getByText('5 selected · 25 matching tasks')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('combobox',{name:'Source'}));
  await userEvent.click(screen.getByRole('option',{name:'System arranged'}));
  await waitFor(()=>expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenCalledWith(expect.objectContaining({origin:'automatic',offset:0})));
  expect(screen.getByText('0 selected · 25 matching tasks')).toBeInTheDocument();
});

test('filters stay fixed while all-result selection is loading',async()=>{
  const original=mocks.fb.loadPlanningHistoryPage;
  let finish:(value:PlanningHistoryPageResult)=>void=()=>{};
  mocks.fb.loadPlanningHistoryPage=vi.fn(options=>options.allIds?new Promise(resolve=>{finish=resolve;}):original!(options));
  mount();await screen.findByText('Historical task 0');
  await userEvent.click(screen.getByRole('button',{name:'Select all filtered results'}));
  expect(screen.getByLabelText('Source')).toBeDisabled();
  expect(screen.getByLabelText('From')).toBeDisabled();
  await userEvent.click(screen.getByRole('combobox',{name:'Source'}));
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(screen.getByRole('combobox',{name:'Source'})).toHaveTextContent('All sources');
  await act(async()=>finish({plans:[],total:25,offset:0,ids:mocks.fb.state.plans.map((plan:StudyPlan)=>plan.id)}));
  expect(screen.getByText('25 selected · 25 matching tasks')).toBeInTheDocument();
  expect(screen.getByLabelText('Source')).toBeEnabled();
});

test('resetting filters restores the full history, first page and empty selection',async()=>{
  mount();await screen.findByText('Historical task 0');
  const reset=screen.getByRole('button',{name:'Reset filters'});
  expect(reset).toBeDisabled();
  await userEvent.click(screen.getByRole('combobox',{name:'Status'}));
  await userEvent.click(screen.getByRole('option',{name:'Skipped by you'}));
  await userEvent.click(screen.getByRole('combobox',{name:'Source'}));
  await userEvent.click(screen.getByRole('option',{name:'User arranged'}));
  chooseDate('From','1 October 2026');
  chooseDate('To','21 October 2026');
  await waitFor(()=>expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenLastCalledWith(expect.objectContaining({status:'skipped',origin:'manual',from:'2026-10-01',to:'2026-10-21'})));
  fireEvent.click(screen.getByRole('button',{name:'Next page'}));await screen.findByText('Historical task 24');
  fireEvent.click(screen.getByRole('button',{name:'Select this page'}));
  expect(screen.getByText('5 selected · 25 matching tasks')).toBeInTheDocument();
  fireEvent.click(reset);await screen.findByText('Historical task 0');
  expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenLastCalledWith(expect.objectContaining({status:'all',skill:'all',origin:'all',reason:'all',from:'',to:'',offset:0}));
  expect(screen.getByRole('combobox',{name:'Status'})).toHaveTextContent('All visible');
  expect(screen.getByRole('combobox',{name:'Source'})).toHaveTextContent('All sources');
  expect(screen.getByLabelText('From')).toHaveValue('');
  expect(screen.getByLabelText('To')).toHaveValue('');
  expect(screen.getByText('0 selected · 25 matching tasks')).toBeInTheDocument();
  expect(reset).toBeDisabled();
});

test('date filters preserve ISO values, clearing and range limits',async()=>{
  mount();await screen.findByText('Historical task 0');
  expect(screen.getByLabelText('From')).toHaveAttribute('placeholder','YYYY-MM-DD');
  chooseDate('From','21 October 2026');
  expect(screen.getByLabelText('From')).toHaveValue('2026-10-21');
  chooseDate('To','20 October 2026');
  expect(mocks.fb.loadPlanningHistoryPage).not.toHaveBeenLastCalledWith(expect.objectContaining({to:'2026-10-20'}));
  chooseDate('To','22 October 2026');
  await waitFor(()=>expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenLastCalledWith(expect.objectContaining({from:'2026-10-21',to:'2026-10-22'})));
  chooseDate('From','23 October 2026');
  expect(mocks.fb.loadPlanningHistoryPage).not.toHaveBeenLastCalledWith(expect.objectContaining({from:'2026-10-23'}));
  chooseDate('From','');
  expect(screen.getByLabelText('From')).toHaveValue('');
  chooseDate('To','20 October 2026');
  chooseDate('From','10 October 2026');
  await waitFor(()=>expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenLastCalledWith(expect.objectContaining({from:'2026-10-10',to:'2026-10-20'})));
});

test('archived deep link switches status filter to archived when server reports targetArchived', async () => {
  const archivedTask = {
    ...mocks.fb.state.plans[0],
    id: 'archived-old',
    title: 'Archived deep link task',
    archivedAt: '2026-09-01T00:00:00Z',
  };
  mocks.fb.loadPlanningHistoryPage = vi.fn(async (options) => {
    if (options.status === 'archived') {
      return { plans: [archivedTask], total: 1, offset: 0, ids: null, targetArchived: true };
    }
    return { plans: [], total: 0, offset: 0, ids: null, targetArchived: options.targetId === 'archived-old' };
  });
  mount('/planning#task-archived-old');
  expect(await screen.findByText('Archived deep link task')).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Archived');
});

test('over-budget confirmation in backlog preview tracks per-date allowOverBudgetDates independently', async () => {
  const state = {
    ...emptyState(),
    settings: { ...emptyState().settings, dailyMinutes: 30, days: [1, 2, 3, 4, 5, 6, 7], planning: { ...emptyState().settings.planning, vocabularyMode: 'fixed' as const, vocabularyMinutes: 0 } },
    plans: [
      { id: 'hold-1', title: 'Task One', kind: 'writing', skill: 'writing', status: 'pending', onHold: true, origin: 'manual', dateKey: '2026-10-22', estimatedMinutes: 40, target: { type: 'question', skill: 'writing', questionId: 'q1', mode: 'timed' }, completion: { type: 'attempt', description: 'Save.' } },
      { id: 'hold-2', title: 'Task Two', kind: 'speaking', skill: 'speaking', status: 'pending', onHold: true, origin: 'manual', dateKey: '2026-10-23', estimatedMinutes: 40, target: { type: 'question', skill: 'speaking', questionId: 's1', mode: 'speaking', part: '2' }, completion: { type: 'attempt', description: 'Save.' } },
    ] as StudyPlan[],
  };
  mocks.fb.state = state;
  mocks.fb.loadPlanningHistoryPage = undefined;
  mocks.fb.saveBacklogPreview = vi.fn(async () => true);
  render(<MemoryRouter><TaskCollection tasks={state.plans} kind="waiting" renderTask={plan => <article>{plan.title}</article>} /></MemoryRouter>);
  const user = userEvent.setup();
  await user.click(screen.getByRole('checkbox', { name: 'Select Task One' }));
  await user.click(screen.getByRole('checkbox', { name: 'Select Task Two' }));
  await user.click(screen.getByRole('button', { name: 'Preview return to schedule' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveClass('modal-workbench');
  expect(dialog.querySelector('.modal-workbench-footer')).toContainElement(
    within(dialog).getByRole('button', { name: 'Save task changes' }),
  );
  expect(within(dialog).getByRole('button', { name: 'Close dialog' })).toBeInTheDocument();
  const boxes = within(dialog).getAllByRole('checkbox');
  expect(boxes).toHaveLength(2);
  await user.click(boxes[0]);
  await user.click(within(dialog).getByRole('button', { name: 'Save task changes' }));
  await waitFor(() => expect(mocks.fb.saveBacklogPreview).toHaveBeenCalledTimes(1));
  const savedPreview = mocks.fb.saveBacklogPreview.mock.calls[0][0];
  expect(Boolean(savedPreview.plans.find((p: StudyPlan) => p.id === 'hold-1')?.onHold)).toBe(false);
  expect(Boolean(savedPreview.plans.find((p: StudyPlan) => p.id === 'hold-2')?.onHold)).toBe(true);
});

test('returning plans from loadPlanningHistoryPage updates tasks without triggering a re-fetch loop when plansRevision is unchanged', async () => {
  const initialPlans = mocks.fb.state.plans as StudyPlan[];
  mocks.fb.plansRevision = 0;
  const view = render(
    <MemoryRouter initialEntries={['/planning']}>
      <TaskCollection tasks={[]} kind="history" renderTask={plan => <article>{plan.title}</article>} />
    </MemoryRouter>,
  );
  await screen.findByText('Historical task 0');
  expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenCalledTimes(1);

  // Simulate FieldbookContext acceptPlanningRows updating state.plans without incrementing plansRevision.
  view.rerender(
    <MemoryRouter initialEntries={['/planning']}>
      <TaskCollection tasks={[...initialPlans]} kind="history" renderTask={plan => <article>{plan.title}</article>} />
    </MemoryRouter>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenCalledTimes(1);
});

test('Phase 4 M4: saving a backlog preview deduplicates reload and plansRevision so history fetches only once', async () => {
  const user = userEvent.setup();
  const viewRef: { current: ReturnType<typeof render> | null } = { current: null };
  const renderTree = () => (
    <MemoryRouter initialEntries={['/planning']}>
      <TaskCollection tasks={mocks.fb.state.plans} kind="history" renderTask={plan => <article>{plan.title}</article>} />
    </MemoryRouter>
  );
  mocks.fb.plansRevision = 0;
  mocks.fb.saveBacklogPreview = vi.fn(async () => {
    mocks.fb.plansRevision = 1;
    viewRef.current?.rerender(renderTree());
    return true;
  });
  viewRef.current = render(renderTree());
  await screen.findByText('Historical task 0');
  mocks.fb.loadPlanningHistoryPage?.mockClear();

  await user.click(screen.getByRole('button', { name: 'Select this page' }));
  await user.click(screen.getByRole('button', { name: 'Preview archive' }));
  await screen.findByRole('dialog');
  await user.click(screen.getByRole('button', { name: 'Save task changes' }));
  await waitFor(() => expect(mocks.fb.saveBacklogPreview).toHaveBeenCalledTimes(1));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(mocks.fb.loadPlanningHistoryPage).toHaveBeenCalledTimes(1);
});
