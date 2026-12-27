import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom';
import { emptyState, dateKey } from '../../domain';
import type { StudyPlan, StudySkill } from '../../domain/plans';
import type { StudyState } from '../../domain/state';
import type { ExamAttempt } from '../../domain/exam/types';
import { TodayPage } from './TodayPage';
import { ExamBackLink } from '../exam/ExamNavigation';
import { rememberVocabularyPosition } from '../vocabulary/vocabularyNavigation';

const mocks=vi.hoisted(()=>({state:{} as StudyState,start:vi.fn(),generate:vi.fn(),skill:'writing'}));
vi.mock('../../context/FieldbookContext',()=>({useFieldbook:()=>({state:mocks.state,activeSkill:mocks.skill,ensureUnifiedPlans:mocks.generate,startPlan:mocks.start})}));
vi.mock('../exam/useExamCatalog',()=>({useExamCatalog:()=>({catalog:{papers:[{id:'paper',book:12,test:2}],sections:[{id:'section',paperId:'paper',part:3,skill:'listening'}]},loading:false,error:'',reload:vi.fn()})}));
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date(2026,9,17,12));mocks.state=emptyState();mocks.start.mockReset().mockResolvedValue(true);mocks.generate.mockReset().mockResolvedValue(true);mocks.skill='writing';});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.useRealTimers();});
const plan=(id: string,skill: StudySkill,status: StudyPlan['status']='pending',day=dateKey(new Date())): StudyPlan=>({id,skill,kind:`${skill}-practice`,status,dateKey:day,title:`${skill} task`,description:'Selected practice',estimatedMinutes:20,origin:'automatic',schemaVersion:2,generationKey:'',startedAt:null,completedAt:null,target:{type:'question',skill:skill==='writing'||skill==='speaking'?skill:'writing',questionId:'q1',mode:'full'},completion:{type:'attempt',description:'Submit the selected section.'}});
const makeAttempt=(patch: Partial<ExamAttempt> & {id: string; skill: ExamAttempt['skill']; sourceId: string; sectionIds: string[]; mode: ExamAttempt['mode']; status: ExamAttempt['status']}): ExamAttempt=>({responses:{},evidence:{},keywords:{},errorReasons:{},startedAt:'2020-01-01T00:00:00Z',updatedAt:'2020-01-01T00:00:00Z',hintsEnabled:true,elapsedSeconds:0,...patch});
const renderPage=()=>render(<MemoryRouter><TodayPage/></MemoryRouter>);

test('only the next task has a primary action and other eligible rows open their exact plan', async () => {
  mocks.state.plans = [
    plan('first', 'reading', 'in_progress'),
    plan('chosen', 'speaking'),
    plan('saved', 'listening', 'in_progress'),
    { ...plan('result', 'vocabulary', 'completed'), kind:'vocabulary', linkedSessionId:'vocabulary-session' },
    plan('finished', 'writing', 'completed'),
    plan('skipped', 'listening', 'skipped'),
  ];
  mocks.state.activePlanId = 'first'; const { container } = renderPage();
  expect(screen.getByRole('button', { name: /^Resume$/ })).toHaveClass('primary');
  expect(screen.queryByRole('button', { name: 'Resume reading task' })).not.toBeInTheDocument();
  expect(container.querySelectorAll('.btn.primary')).toHaveLength(1);
  for (const [id, name] of [['chosen', 'Start speaking task'], ['saved', 'Resume listening task'], ['result', 'View vocabulary task']]) {
    const action = screen.getByRole('button', { name });
    expect(action).toHaveClass('line');
    await userEvent.click(action);
    expect(mocks.start).toHaveBeenLastCalledWith(id, { force: false, onError: expect.any(Function) });
  }
  expect(container.querySelector('.study-work-row[data-plan-id="finished"] button')).toBeNull();
  expect(container.querySelector('.study-work-row[data-plan-id="skipped"] button')).toBeNull();
});

test('existing partial learning batches display their actual count in the next task and daily list',async()=>{
 mocks.state.plans=[{...plan('partial','vocabulary'),title:'Vocabulary - Learn 10 words',target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'definition',batchSize:10,cards:Array.from({length:7},(_,i)=>({entryId:`word-${i}`,senseId:'meaning'}))}}];
 renderPage();
 expect(await screen.findByRole('heading',{name:'Vocabulary - Learn 7 words'})).toBeInTheDocument();
 expect(screen.getAllByText('Vocabulary - Learn 7 words')).toHaveLength(2);
 expect(screen.queryByText('Vocabulary - Learn 10 words')).not.toBeInTheDocument();
 await userEvent.click(screen.getByText('Why 7 words?'));
 expect(screen.getByText(/saved selection of 7 words/)).toBeVisible();
});

test('held and archived tasks cannot appear as next work, inflate today or return as previous work',()=>{
 mocks.state.plans=[plan('current','reading'),...['held','archived'].flatMap(kind=>[0,1,2].map(offset=>({...plan(`${kind}-${offset}`,kind==='held'?'listening':'speaking',offset===0?'in_progress':'pending',offset===0?dateKey(new Date()):offset===1?'2020-01-01':'2099-01-01'),...(kind==='held'?{onHold:true}:{archivedAt:'2026-10-16'})})))];
 mocks.state.activePlanId='held-0';
 const {container}=renderPage();
 expect(container.querySelector('.study-next')).toHaveAttribute('data-plan-id','current');
 expect(container.querySelector('.study-summary')).toHaveTextContent('Estimated work completed: 0 of 20 min · 30 min budget');
 expect(container.querySelector('.study-summary')).toHaveTextContent('0/1 task done');

 expect(screen.queryByText('listening task')).not.toBeInTheDocument();
 expect(screen.queryByText('speaking task')).not.toBeInTheDocument();
 expect(screen.queryByRole('region',{name:'Continue previous tasks'})).not.toBeInTheDocument();
});

test('one next task is unified and does not depend on the active skill',async()=>{
  mocks.state.plans=[plan('listen','listening')];mocks.skill='writing';renderPage();
  await screen.findByRole('heading',{name:'listening task'});
  expect(screen.getAllByText(/20 min/)).toHaveLength(2);
  expect(document.querySelector('.study-work-row.is-current')).toHaveTextContent('Up next');
  expect(document.querySelector('.study-work-row.is-current')).not.toHaveTextContent('Shown above');
  await userEvent.click(screen.getByRole('button',{name:'Start'}));expect(mocks.start).toHaveBeenCalledWith('listen',{force:false,onError:expect.any(Function)});
});
test('resumes existing progress before overdue or new tasks',async()=>{
  mocks.state.plans=[plan('overdue','reading','pending','2020-01-01'),plan('resume','speaking','in_progress')];renderPage();
  await userEvent.click(screen.getByRole('button',{name:'Resume'}));expect(mocks.start).toHaveBeenCalledWith('resume',{force:false,onError:expect.any(Function)});
  expect(screen.getByRole('link',{name:'1 overdue task'})).toHaveAttribute('href','/planning?view=waiting');
});
test('blocked source content remains retryable',async()=>{
  mocks.state.plans=[plan('reading','reading')];mocks.start.mockRejectedValueOnce(new Error('The selected section is unavailable.'));
  renderPage();await userEvent.click(screen.getByRole('button',{name:'Start'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('The selected section is unavailable.');
  await userEvent.click(screen.getByRole('button',{name:'Retry task'}));expect(mocks.start).toHaveBeenCalledTimes(2);
});
test('completion summary lists the skills with tasks today',async()=>{
  mocks.state.plans=[plan('read','reading','completed'),plan('vocab','vocabulary','completed')];const {container}=renderPage();
  await waitFor(()=>expect(mocks.generate).toHaveBeenCalled());
  expect(container.querySelector('.study-summary-total')).toHaveTextContent('2/2 tasks done');
  expect(container.querySelector('.study-summary-minutes')).toHaveTextContent('Estimated work completed: 40 of 40 min · 30 min budget · 10 min over budget');
  expect(container.querySelector('.study-summary .study-over-budget')).toHaveTextContent('10 min over budget');
  expect(screen.getByText('By skill').closest('details')).not.toHaveAttribute('open');
  await userEvent.click(screen.getByText('By skill'));
  expect(screen.getByText('By skill').closest('details')).toHaveAttribute('open');
  expect(screen.getAllByText('1 done')).toHaveLength(2);
  expect(screen.getByRole('heading',{name:'Today is complete'})).toBeInTheDocument();
  expect(container.querySelector('.study-summary')).not.toHaveTextContent(/writing/i);
});
test('a first-run learner sees the plan without an empty completion summary',async()=>{
  mocks.state.plans=[plan('first','reading')];const {container}=renderPage();
  expect(await screen.findByRole('heading',{name:'reading task'})).toBeInTheDocument();
  expect(container.querySelector('.study-summary')).toBeNull();
});
test('plan persistence failure exposes a retry and never displays unsaved generated tasks',async()=>{
  mocks.generate.mockResolvedValueOnce(false);renderPage();
  await screen.findByRole('button',{name:'Retry plan'});
  expect(screen.getByRole('heading',{name:'Plan unavailable'})).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Today is complete'})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button',{name:'Retry plan'}));expect(mocks.generate).toHaveBeenCalledTimes(2);
});
test('an empty day waits for planning and never claims unearned completion',async()=>{
  let finish!: (value: boolean) => void; mocks.generate.mockImplementation(()=>new Promise<boolean>(resolve=>{finish=resolve;}));
  renderPage();
  expect(screen.getByText('Preparing your plan…')).toBeVisible();
  expect(screen.queryByRole('heading',{name:'Today is complete'})).not.toBeInTheDocument();
  await waitFor(()=>expect(mocks.generate).toHaveBeenCalled());
  finish(true);
  expect(await screen.findByRole('heading',{name:'No tasks planned yet'})).toBeInTheDocument();
});

test('a Sunday rest day is distinct from completing a study day',async()=>{
  vi.setSystemTime(new Date(2026,9,18,12));
  renderPage();await waitFor(()=>expect(mocks.generate).toHaveBeenCalled());
  expect(await screen.findByRole('heading',{name:'Rest day'})).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Today is complete'})).not.toBeInTheDocument();
  expect(screen.getAllByText(/Rest day/)).toHaveLength(1);
  expect(screen.getByText('You can still add a task in Planning.')).toBeInTheDocument();
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  expect(screen.queryByText('0/0')).not.toBeInTheDocument();
});
test('today progress takes priority over old work and previous tasks keep their own dates and actions',async()=>{
  mocks.state.plans=[plan('old','reading','in_progress','2020-01-01'),plan('current','speaking','in_progress')];
  const {container}=renderPage();
  const next=container.querySelector<HTMLElement>('.study-next')!;
  expect(within(next).getByRole('heading',{name:'speaking task'})).toBeInTheDocument();
  expect(next).toHaveAttribute('data-plan-id','current');
  await userEvent.click(within(next).getByRole('button',{name:'Resume'}));
  expect(mocks.start).toHaveBeenLastCalledWith('current',{force:false,onError:expect.any(Function)});
  const previous=screen.getByRole('region',{name:'Continue previous tasks'});
  const old=within(previous).getByRole('article');
  expect(old).toHaveAttribute('data-plan-id','old');expect(old).toHaveTextContent('Due Wed 1 Jan 2020');
  await userEvent.click(within(old).getByRole('button',{name:'Resume'}));
  expect(mocks.start).toHaveBeenLastCalledWith('old',{force:false,onError:expect.any(Function)});
});
test('the active eligible task takes priority and its overdue detail resumes that exact plan',async()=>{
  mocks.state.activePlanId='chosen';mocks.state.plans=[plan('old','reading','in_progress','2020-01-01'),plan('today','speaking','in_progress'),plan('chosen','listening','in_progress','2020-01-02')];
  const {container}=renderPage();const next=container.querySelector<HTMLElement>('.study-next')!;
  expect(next).toHaveAttribute('data-plan-id','chosen');expect(next).toHaveTextContent('Due Thu 2 Jan 2020');
  await userEvent.click(within(next).getByRole('button',{name:'Resume'}));
  expect(mocks.start).toHaveBeenLastCalledWith('chosen',{force:false,onError:expect.any(Function)});
  expect(screen.getByRole('region',{name:'Continue previous tasks'}).querySelector('[data-plan-id="chosen"]')).toBeNull();
});
test('future and completed active plans cannot displace today or an unfinished exam hijack its detail',async()=>{
  mocks.state.activePlanId='future';mocks.state.plans=[plan('future','reading','in_progress','2099-01-01'),plan('today','speaking')];
  mocks.state.examAttempts=[makeAttempt({id:'attempt-old',status:'paused',skill:'listening',mode:'practice',sourceId:'paper',sectionIds:['section'],timeLimitSeconds:1200,updatedAt:'2020-01-01'})];
  const {container,rerender}=renderPage();expect(within(container.querySelector<HTMLElement>('.study-next')!).getByRole('heading',{name:'speaking task'})).toBeInTheDocument();
  const previous=screen.getByRole('region',{name:'Continue previous tasks'});
  expect(within(previous).getByRole('link',{name:'Resume'})).toHaveAttribute('href','/listening/section?attempt=attempt-old&returnTo=%2F%23exam-attempt-attempt-old');
  expect(within(previous).getByRole('heading',{name:'Resume Cambridge 12 · Test 2 · Part 3'})).toBeInTheDocument();
  expect(previous).toHaveTextContent(/Saved \w{3} \d{1,2} \w{3} 20\d\d · 0 answers/);
  expect(previous).not.toHaveTextContent(/min remaining|min left/);
  mocks.state.plans[0].status='completed';rerender(<MemoryRouter><TodayPage/></MemoryRouter>);
  expect(within(container.querySelector<HTMLElement>('.study-next')!).getByRole('heading',{name:'speaking task'})).toBeInTheDocument();
});

test('a paused mock shows the time left on its clock and names its test',()=>{
  mocks.state.plans=[plan('today','speaking')];
  mocks.state.examAttempts=[makeAttempt({id:'mock-1',status:'paused',skill:'listening',mode:'mock',sourceId:'paper',sectionIds:['section'],timeLimitSeconds:1800,elapsedSeconds:600,responses:{q1:'river'},updatedAt:'2026-10-16T10:00:00Z'})];
  renderPage();
  const previous=screen.getByRole('region',{name:'Continue previous tasks'});
  expect(within(previous).getByRole('heading',{name:'Resume Cambridge 12 · Test 2 mock'})).toBeInTheDocument();
  expect(previous).toHaveTextContent('20 min left');
  expect(within(previous).getByRole('link',{name:'Resume'})).toHaveAttribute('href','/listening/mock/paper?attempt=mock-1&returnTo=%2F%23exam-attempt-mock-1');
});

function ResumeRoutes() {
  return <Routes>
    <Route path="/today" element={<TodayPage/>}/>
    <Route path="/listening/:sectionId" element={<ExamBackLink fallback="/listening"/>}/>
  </Routes>;
}

test('standalone resume uses the practice guard and returns to the owned Today entry', async()=>{
  mocks.state.examAttempts=[makeAttempt({id:'saved:reading',status:'paused',skill:'listening',mode:'practice',sourceId:'paper',sectionIds:['section'],retryOfAttemptId:'original',updatedAt:'2026-10-16T10:00:00Z'})];
  const before = {url:window.location.href, state:window.history.state};
  window.history.replaceState(null, '', '/today?entry=menu');
  const source = '/today?entry=menu#exam-attempt-saved%3Areading';
  const guard = vi.fn((event: Event) => event.preventDefault());
  document.addEventListener('fieldbook:before-navigate', guard, {once:true});
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
  try {
    render(<BrowserRouter><ResumeRoutes/></BrowserRouter>);
    const link = screen.getByRole<HTMLAnchorElement>('link',{name:'Resume'});
    const destination = new URL(link.href);
    expect(destination.searchParams.get('returnTo')).toBe(source);
    expect(destination.searchParams.get('retry')).toBe('original');
    await userEvent.click(link);
    expect(guard).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/today');
    const sourceIndex = window.history.state.idx;
    act(()=>(guard.mock.calls[0][0] as CustomEvent<{proceed: () => void}>).detail.proceed());
    expect(window.history.state.idx).toBe(sourceIndex + 1);
    expect(window.history.state.usr.examReturn.sourceUrl).toBe(source);
    await userEvent.click(screen.getByRole('link',{name:'Back to Today'}));
    const card = await screen.findByRole('article');
    expect(card).toHaveAttribute('id','exam-attempt-saved:reading');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(source);
    expect(window.history.state.idx).toBe(sourceIndex);
    await waitFor(()=>expect(card).toHaveFocus());
  } finally {
    document.removeEventListener('fieldbook:before-navigate', guard);
    cleanup();
    window.history.replaceState(before.state, '', before.url);
  }
});

test('a direct return URL focuses the original attempt even after another session supersedes it', async()=>{
  const attempt = makeAttempt({id:'original-attempt',status:'completed',skill:'listening',mode:'practice',sourceId:'paper',sectionIds:['section'],updatedAt:'2026-10-16T10:00:00Z'});
  mocks.state.examAttempts=[attempt,{...attempt,id:'newer-attempt',status:'active',updatedAt:'2026-10-17T10:00:00Z'}];
  const source = '/today?entry=reload#exam-attempt-original-attempt';
  const practice = `/listening/section?${new URLSearchParams({returnTo:source})}`;
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
  render(<MemoryRouter initialEntries={[practice]}><ResumeRoutes/></MemoryRouter>);
  await userEvent.click(screen.getByRole('link',{name:'Back to Today'}));
  const card = await screen.findByRole('article');
  expect(card).toHaveAttribute('id','exam-attempt-original-attempt');
  expect(within(card).getByRole('link',{name:'View result'})).toHaveAttribute('href',`/listening/review/original-attempt?${new URLSearchParams({returnTo:source})}`);
  await waitFor(()=>expect(card).toHaveFocus());
});

test('Today next task retains a stable focus anchor for practice returns',async()=>{
  mocks.state.plans=[plan('vocabulary-review','vocabulary')];const view=renderPage();
  await screen.findByRole('button',{name:'Start'});
  expect(view.container.querySelector('#task-vocabulary-review')).toHaveAttribute('tabindex','-1');
});

test('Today completed tasks keep their return anchor after the next task changes',async()=>{
  mocks.state.plans=[plan('review-done','vocabulary','completed'),plan('next','reading')];const view=renderPage();
  await screen.findByRole('button',{name:'Start'});
  expect(view.container.querySelector('#task-review-done')).toHaveAttribute('tabindex','-1');
});

test('completed overdue return targets retain their exact Today anchor without an overdue grid',async()=>{
 mocks.state.plans=[plan('old-completed','vocabulary','completed','2020-01-01'),...Array.from({length:40},(_,index)=>plan(`old-${index}`,'reading','pending','2020-01-01'))];
 vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
 rememberVocabularyPosition('/today#task-old-completed','task-old-completed');
 const view=render(<MemoryRouter initialEntries={[{pathname:'/today',hash:'#task-old-completed',state:{vocabularyRestore:true}}]}><TodayPage/></MemoryRouter>);
 await waitFor(()=>expect(mocks.generate).toHaveBeenCalled());
 expect(view.container.querySelector('#task-old-completed')).toHaveAttribute('tabindex','-1');
 await waitFor(()=>expect(view.container.querySelector('#task-old-completed')).toHaveFocus());
 expect(view.container.querySelectorAll('.study-previous .study-task').length).toBeLessThanOrEqual(4);
 expect(screen.getByRole('link',{name:/40 overdue tasks/})).toHaveAttribute('href','/planning?view=waiting');
 expect(screen.getByRole('link',{name:'View all 40 waiting tasks'})).toHaveAttribute('href','/planning?view=waiting');
});

test('Today renders exam countdown, study streak, due vocabulary count, and Review early link when due is 0', () => {
  mocks.state.settings.examDate = '2026-10-27';
  mocks.state.studyActivityDates = ['2026-10-17T08:00:00Z', '2026-10-16T08:00:00Z'];
  mocks.state.vocabulary = [
    { id: 'v1', term: 'resilient', category: 'word', meaning: 'Quick to recover.', example: '', tags: [], sources: [], senses: [{ id: 's1', definition: 'Quick to recover.', example: '', pos: 'adj' }], createdAt: '', updatedAt: '' },
  ];
  mocks.state.vocabularyStates = [
    {
      id: 'vs1',
      entryId: 'v1',
      senseId: 's1',
      manualStatus: 'new',
      reviewCount: 0,
      updatedAt: '',
      cards: { definition: { due: new Date('2099-01-01T00:00:00Z'), reps: 1, lapses: 0, state: 0, learning_steps: 0, stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0 } },
      dimensions: { meaning: { successes: 1, failures: 0, partials: 0 }, listening: { successes: 0, failures: 0, partials: 0 }, spelling: { successes: 0, failures: 0, partials: 0 }, usage: { successes: 0, failures: 0, partials: 0 } },
      wrong: { active: false, successesSinceFailure: 0, modes: {} },
    },
  ];
  mocks.state.plans = [plan('today-task', 'reading')];
  renderPage();

  expect(screen.getByText(/10\s*days?/i)).toBeInTheDocument();
  expect(screen.getByText(/2\s*days?/i)).toBeInTheDocument();
  expect(screen.getByText(/0\s*due/i)).toBeInTheDocument();
  const overview = screen.getByRole('region', { name: 'Study overview' });
  expect(overview).toHaveClass('study-overview-strip');
  const earlyLink = screen.getByRole('link', { name: /Review early/i });
  expect(earlyLink).toHaveAttribute('href', '/vocabulary/review?early=1');
});

test('planning.css styles .study-overview-strip and WCAG-compliant .study-status-dot without !important', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const css = readFileSync(resolve(process.cwd(), 'src/styles/planning.css'), 'utf8');
  expect(css).toMatch(/\.study-overview-strip\s*\{[^}]*flex-wrap:\s*wrap/);
  expect(css).toMatch(/\.study-status-dot\s*\{[^}]*background:\s*var\(--muted\)/);
  expect(css).toMatch(/\.study-status-dot\.skipped\s*\{[^}]*border:\s*2px solid var\(--input-border\)/);
  expect(css).not.toMatch(/!important/);
});

test('Today overview links due vocabulary to /vocabulary/review and past exam date to /settings/target', () => {
  mocks.state.settings.examDate = '2026-10-10';
  mocks.state.plans = [plan('today-task', 'reading')];
  renderPage();

  const dueLink = screen.getByRole('link', { name: /0\s+due vocabulary/i });
  expect(dueLink).toHaveAttribute('href', '/vocabulary/review');

  const pastExamLink = screen.getByRole('link', { name: 'Exam date passed · Update in Settings' });
  expect(pastExamLink).toHaveAttribute('href', '/settings/target');
});
