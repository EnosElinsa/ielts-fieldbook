import type { ReactNode } from 'react';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { ExamAttempt } from '../../domain/exam/types';
import type { StudyPlan } from '../../domain/plans';
import type { AssessmentCriterion, AssessmentRecord, Attempt, StudySettings } from '../../domain/state';
import { ProgressPage } from './ProgressPage';

type MockAssessment = Omit<Partial<AssessmentRecord>, 'criteria'> & {
  criteria?: Array<Partial<AssessmentCriterion>>;
};

type MockProgressState = {
  sessions: Array<Omit<Partial<Attempt>, 'skill'> & { skill?: string }>;
  assessments: MockAssessment[];
  plans: Array<Partial<StudyPlan>>;
  examAttempts: Array<Partial<ExamAttempt>>;
  settings: Partial<StudySettings>;
};

const mock = vi.hoisted(() => ({ readPlans: vi.fn(), lineChartRender: vi.fn(), lineProps: [] as Array<Record<string, unknown>>, owner: 'account-one', state: { sessions: [], assessments: [], plans: [], examAttempts: [], settings: {} } as MockProgressState }));
vi.mock('../../storage/progressPlans', () => ({ loadProgressPlans: (...args: unknown[]) => mock.readPlans(...args) }));
vi.mock('../../storage/accountIdentity', () => ({ accountId: () => mock.owner, accountGeneration: () => 1 }));
vi.mock('../../context/FieldbookContext',()=>({useFieldbook:()=>({activeSkill:'writing',state:mock.state})}));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children?: ReactNode }) => children,
  LineChart: ({ children, data }: { children?: ReactNode; data?: Array<{ label?: string }> }) => {
    mock.lineChartRender(data);
    return <div><output aria-label="Chart points">{(data || []).map(point => point.label).join(' | ')}</output>{children}</div>;
  },
  CartesianGrid: () => null,
  Line: (props: Record<string, unknown>) => { mock.lineProps.push(props); return null; },
  ReferenceLine: () => null,
  Tooltip: ({ labelFormatter }: { labelFormatter?: (label: string, payload: Array<{ payload: { attempt: number; label: string } }>) => ReactNode }) => <output aria-label="Tooltip label">{labelFormatter?.('ignored', [{ payload: { attempt: 1, label: '13 Oct, 11:00' } }])}</output>,
  XAxis: ({ dataKey, tickFormatter }: { dataKey?: string; tickFormatter?: (value: string) => ReactNode }) => <output aria-label="X axis">{dataKey}: {tickFormatter?.('13 Oct, 11:00')}</output>,
  YAxis: ({ ticks }: { ticks?: number[] }) => <output aria-label="Y axis">{(ticks || []).join(',')}</output>,
}));
vi.mock('../vocabulary/VocabularyPages',()=>({VocabularyProgressPage:({since}: {since?: number})=> <div>Vocabulary evidence panel<output aria-label="Vocabulary range">{since}</output></div>}));
beforeEach(() => { mock.owner = 'account-one'; mock.state.sessions = []; mock.state.assessments = []; mock.state.plans = []; mock.state.examAttempts = []; mock.state.settings = {}; mock.lineChartRender.mockClear(); mock.lineProps = []; mock.readPlans.mockReset().mockImplementation(async () => ({ plans: mock.state.plans, total: mock.state.plans.length, offset: 0, limit: 20 })); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
function Location(){return <output>{useLocation().search}</output>}
test('legacy vocabulary category opens vocabulary and selector persists category',async ()=>{
render(<MemoryRouter initialEntries={['/progress?category=vocabulary']}><ProgressPage/><Location/></MemoryRouter>);
expect(await screen.findByText('Vocabulary evidence panel')).toBeInTheDocument();
fireEvent.click(screen.getByRole('combobox', { name: 'Progress skill'}));fireEvent.click(screen.getByRole('option',{name:'Speaking'}));
expect(screen.getByText('?category=speaking')).toBeInTheDocument();
});

test('vocabulary category hides task filters and passes the selected range to activity', async () => {
  render(<MemoryRouter initialEntries={['/progress?category=vocabulary']}><ProgressPage /></MemoryRouter>);
  expect(screen.queryByRole('combobox', { name: 'Task or part' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Review vocabulary' })).toHaveAttribute('href', '/vocabulary/review');
  await screen.findByText('Vocabulary evidence panel');
  fireEvent.click(screen.getByRole('combobox', { name: 'Time range' }));
  fireEvent.click(screen.getByRole('option', { name: 'All time' }));
  expect(screen.getByLabelText('Vocabulary range')).toHaveTextContent('0');
});

test('speaking progress opens speaking attempts regardless of the active workspace', () => {
  render(<MemoryRouter initialEntries={['/progress?category=speaking']}><ProgressPage /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Review attempts' })).toHaveAttribute('href', '/review?skill=speaking');
});

test('feedback in the selected range retains the task and mode of an older source attempt', () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 9, 14, 12));
  mock.state.sessions = [{ id: 'old', skill: 'writing', type: '2', date: '2026-06-01', practiceMode: 'timed' }];
  mock.state.assessments = [{ id: 'score', sessionId: 'old', date: '2026-10-13', overall: '6.5' }];
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=7&task=2']}><ProgressPage /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'View feedback' })).toHaveAttribute('href', '/review/score');
  expect(screen.getByRole('heading', { name: 'Daily practice' })).toBeInTheDocument();
  expect(document.querySelectorAll('.week-bar')).toHaveLength(7);
});

test('the band trend is dated on the x-axis with whole-band ticks from 0 to 9', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 9, 14, 12));
  mock.state.sessions = [{ id: 'old', skill: 'writing', type: '2', date: '2026-10-01', practiceMode: 'timed' }];
  mock.state.assessments = [{ id: 'score', sessionId: 'old', date: new Date(2026, 9, 13, 11).toISOString(), overall: '6.5' }];
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=30&task=2']}><ProgressPage /></MemoryRouter>);
  expect(await screen.findByLabelText('X axis')).toHaveTextContent('label: 13 Oct');
  expect(screen.getByLabelText('X axis')).not.toHaveTextContent('11:00');
  expect(screen.getByLabelText('Chart points')).toHaveTextContent('13 Oct, 11:00');
  expect(screen.getByLabelText('Y axis')).toHaveTextContent('0,1,2,3,4,5,6,7,8,9');
  expect(screen.getByLabelText('Tooltip label')).toHaveTextContent('Attempt 1 · 13 Oct, 11:00');
  expect(mock.lineChartRender).toHaveBeenCalledTimes(1);
});

test('speaking progress renders the lazy band trend chart while reading, listening, and vocabulary do not mount it', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 9, 14, 12));
  mock.state.sessions = [
    { id: 'sp-1', skill: 'speaking', type: '2', date: '2026-10-13', practiceMode: 'timed' },
    { id: 'rd-1', skill: 'reading', type: 'passage', date: '2026-10-13', practiceMode: 'timed' },
    { id: 'ls-1', skill: 'listening', type: 'section', date: '2026-10-13', practiceMode: 'timed' },
  ];
  mock.state.assessments = [
    { id: 'a-sp', sessionId: 'sp-1', date: new Date(2026, 9, 13, 11).toISOString(), overall: '7.0' },
    { id: 'a-rd', sessionId: 'rd-1', date: new Date(2026, 9, 13, 11).toISOString(), overall: '8.0' },
    { id: 'a-ls', sessionId: 'ls-1', date: new Date(2026, 9, 13, 11).toISOString(), overall: '8.5' },
  ];

  const speaking = render(<MemoryRouter initialEntries={['/progress?category=speaking&range=30']}><ProgressPage /></MemoryRouter>);
  expect(await screen.findByLabelText('Chart points')).toHaveTextContent('13 Oct, 11:00');
  expect(mock.lineChartRender).toHaveBeenCalled();
  speaking.unmount();

  for (const category of ['reading', 'listening', 'vocabulary'] as const) {
    mock.lineChartRender.mockClear();
    const view = render(<MemoryRouter initialEntries={[`/progress?category=${category}&range=30`]}><ProgressPage /></MemoryRouter>);
    if (category === 'vocabulary') {
      await screen.findByText('Vocabulary evidence panel');
    } else {
      await waitFor(() => expect(mock.readPlans).toHaveBeenCalled());
    }
    expect(mock.lineChartRender).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Chart points')).not.toBeInTheDocument();
    view.unmount();
  }
});

test('skipped study tasks have a visible status and can be selected in the status filter', async () => {
  mock.state.plans = [{ id: 'skip', title: 'Skipped essay task', skill: 'writing', kind: '2', dateKey: '2026-10-13', status: 'skipped' }];
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
  expect(await screen.findByText('Skipped')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('combobox', { name: 'Plan status' }));
  fireEvent.click(screen.getByRole('option', { name: 'Skipped' }));
  expect(await screen.findByText('Skipped essay task')).toBeInTheDocument();
});

test('direct entry loads historical plans without a prior Planning History visit', async () => {
  mock.readPlans.mockResolvedValue({ plans: [{ id: 'old-plan', title: 'Completed historical overview', dateKey: '2026-10-13', status: 'completed' }], total: 1, offset: 0, limit: 20 });
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
  expect(await screen.findByText('Completed historical overview')).toBeInTheDocument();
  expect(mock.state.plans).toEqual([]);
});

test('a plan read failure is retryable rather than claiming that history is empty', async () => {
  mock.readPlans.mockRejectedValueOnce(new Error('History is offline')).mockResolvedValueOnce({ plans: [{ id: 'recovered', title: 'Recovered plan', dateKey: '2026-10-13', status: 'completed' }], total: 1, offset: 0, limit: 20 });
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('History is offline');
  expect(screen.queryByText('No plans in this range.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry plans' }));
  expect(await screen.findByText('Recovered plan')).toBeInTheDocument();
});

test('returning to a previously failed status can show a successful fresh read', async () => {
  mock.readPlans.mockRejectedValueOnce(new Error('History is offline')).mockResolvedValue({ plans: [{ id: 'back', title: 'Fresh history', dateKey: '2026-10-13', status: 'completed' }], total: 1, offset: 0, limit: 20 });
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('combobox', { name: 'Plan status' }));
  fireEvent.click(screen.getByRole('option', { name: 'Completed' }));
  await screen.findByText('Fresh history');
  fireEvent.click(screen.getByRole('combobox', { name: 'Plan status' }));
  fireEvent.click(screen.getByRole('option', { name: 'Any status' }));
  expect(await screen.findByText('Fresh history')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('plan pagination stays bounded and a new status starts from the first page', async () => {
  mock.readPlans.mockImplementation(async ({ offset, status }) => ({ plans: [{ id: `page-${offset}`, title: `${status} history ${offset}`, dateKey: '2026-10-13', status: 'completed' }], total: 41, offset, limit: 20 }));
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
  await screen.findByText('all history 0');
  expect(screen.getByRole('button', { name: 'Previous page' })).toHaveAttribute('aria-disabled', 'true');
  const nextPage = screen.getByRole('button', { name: 'Next page' });
  nextPage.focus();
  fireEvent.click(nextPage);
  await screen.findByText('all history 20');
  expect(mock.readPlans).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 20, limit: 20 }));
  expect(nextPage).toHaveFocus();
  fireEvent.click(screen.getByRole('combobox', { name: 'Plan status' }));
  fireEvent.click(screen.getByRole('option', { name: 'Completed' }));
  await screen.findByText('completed history 0');
  expect(mock.readPlans).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, status: 'completed' }));
  fireEvent.click(screen.getByRole('combobox', { name: 'Time range' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Last 7 days' }));
  await waitFor(() => expect(mock.readPlans).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0, status: 'completed', from: expect.any(String) })));
  expect(mock.state.plans).toEqual([]);
});

test.each([0, 20])('a successful empty page with a reduced total of %s returns to the first page', async total => {
  mock.readPlans.mockResolvedValueOnce({ plans: [{ id: 'first', title: 'Initial history', dateKey: '2026-10-13', status: 'pending' }], total: 21 });
  mock.readPlans.mockResolvedValueOnce({ plans: [], total });
  mock.readPlans.mockResolvedValueOnce({ plans: total ? [{ id: 'remaining', title: 'Remaining history', dateKey: '2026-10-13', status: 'pending' }] : [], total });
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
  await screen.findByText('Initial history');
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await screen.findByText(total ? 'Remaining history' : 'No plans in this range.');
  expect(mock.readPlans).toHaveBeenCalledTimes(3);
  expect(mock.readPlans).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0 }));
  expect(screen.queryByRole('navigation', { name: 'Study plan pages' })).not.toBeInTheDocument();
});

test('a reduced total clamps to the last valid page while pagination remains visible', async () => {
  mock.readPlans.mockResolvedValueOnce({ plans: [{ id: 'first', title: 'First page', dateKey: '2026-10-13', status: 'pending' }], total: 41 });
  mock.readPlans.mockResolvedValueOnce({ plans: [{ id: 'second', title: 'Second page', dateKey: '2026-10-13', status: 'pending' }], total: 41 });
  mock.readPlans.mockResolvedValueOnce({ plans: [], total: 21 });
  mock.readPlans.mockResolvedValueOnce({ plans: [{ id: 'last', title: 'Last valid page', dateKey: '2026-10-13', status: 'pending' }], total: 21 });
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
  await screen.findByText('First page');
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await screen.findByText('Second page');
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await screen.findByText('Last valid page');
  expect(screen.getByText('Page 2 of 2 · 21 plans')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Next page' })).toHaveAttribute('aria-disabled', 'true');
  expect(mock.readPlans).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 20 }));
});

test.each(['Retry plans', 'First page'])('a rejected later page can recover through %s without repeating an invalid offset', async action => {
  mock.readPlans.mockResolvedValueOnce({ plans: [{ id: 'first', title: 'Initial history', dateKey: '2026-10-13', status: 'pending' }], total: 21 });
  mock.readPlans.mockRejectedValueOnce({ code: 'PGRST103', message: 'Requested range not satisfiable' });
  mock.readPlans.mockResolvedValueOnce({ plans: [{ id: 'remaining', title: 'Remaining history', dateKey: '2026-10-13', status: 'pending' }], total: 20 });
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
  await screen.findByText('Initial history');
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await screen.findByRole('alert');
  expect(mock.readPlans).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('button', { name: 'First page' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: action }));
  await screen.findByText('Remaining history');
  expect(mock.readPlans).toHaveBeenCalledTimes(3);
  expect(mock.readPlans).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0 }));
});

test('a late previous-account response cannot replace the current account history', async () => {
  let finishPrevious!: (value: unknown) => void;
  mock.readPlans.mockImplementationOnce(() => new Promise(resolve => { finishPrevious = resolve; }));
  const ui = <MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>;
  const view = render(ui);
  mock.owner = 'account-two';
  mock.readPlans.mockResolvedValueOnce({ plans: [{ id: 'current', title: 'Current account history', dateKey: '2026-10-13', status: 'completed' }], total: 1, offset: 0, limit: 20 });
  view.rerender(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
  await screen.findByText('Current account history');
  finishPrevious({ plans: [{ id: 'previous', title: 'Previous account history', dateKey: '2026-10-13', status: 'completed' }], total: 1, offset: 0, limit: 20 });
  await Promise.resolve();
  expect(screen.queryByText('Previous account history')).not.toBeInTheDocument();
  expect(screen.getByText('Current account history')).toBeInTheDocument();
});

test.each(['reading', 'listening'] as const)('direct %s progress loads historical study plans via read-only summary with level-3 heading', async category => {
  mock.readPlans.mockResolvedValue({ plans: [{ id: `${category}-old`, title: `Historical ${category} plan`, dateKey: '2026-10-13', status: 'completed' }], total: 1, offset: 0, limit: 20 });
  render(<MemoryRouter initialEntries={[`/progress?category=${category}&range=all`]}><ProgressPage /></MemoryRouter>);
  expect(await screen.findByText(`Historical ${category} plan`)).toBeInTheDocument();
  expect(mock.readPlans).toHaveBeenCalledWith(expect.objectContaining({ skill: category }));
  expect(screen.getByRole('heading', { level: 3, name: 'Study plans' })).toBeInTheDocument();
  expect(mock.state.plans).toEqual([]);
});

test('score history table uses column scopes and associates View feedback links with their attempt dates', () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 9, 14, 12));
  mock.state.sessions = [{ id: 's1', skill: 'writing', type: '2', date: '2026-10-01', practiceMode: 'timed' }];
  mock.state.assessments = [{ id: 'a1', sessionId: 's1', date: new Date(2026, 9, 13, 11).toISOString(), overall: '7.0' }];
  const { container } = render(<MemoryRouter initialEntries={['/progress?category=writing&range=30']}><ProgressPage /></MemoryRouter>);
  const headers = Array.from(container.querySelectorAll('.progress-score-table th'));
  expect(headers).toHaveLength(3);
  headers.forEach(th => expect(th).toHaveAttribute('scope', 'col'));
  const link = screen.getByRole('link', { name: 'View feedback' });
  expect(link).toHaveAccessibleDescription(/13 Oct/);
});

test('more than three speaking score groups receive distinct non-colliding stroke colors', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 9, 14, 12));
  mock.state.sessions = [
    { id: 'sp-1', skill: 'speaking', part: '1', date: '2026-10-10', practiceMode: 'timed' },
    { id: 'sp-2', skill: 'speaking', part: '2', date: '2026-10-11', practiceMode: 'timed' },
    { id: 'sp-3', skill: 'speaking', part: '3', date: '2026-10-12', practiceMode: 'timed' },
    { id: 'sp-u', skill: 'speaking', date: '2026-10-13', practiceMode: 'timed' },
  ];
  mock.state.assessments = [
    { id: 'a-1', sessionId: 'sp-1', date: '2026-10-10T10:00:00.000Z', overall: '6.0' },
    { id: 'a-2', sessionId: 'sp-2', date: '2026-10-11T10:00:00.000Z', overall: '6.5' },
    { id: 'a-3', sessionId: 'sp-3', date: '2026-10-12T10:00:00.000Z', overall: '7.0' },
    { id: 'a-u', sessionId: 'sp-u', date: '2026-10-13T10:00:00.000Z', overall: '6.5' },
  ];
  render(<MemoryRouter initialEntries={['/progress?category=speaking&range=30']}><ProgressPage /></MemoryRouter>);
  await waitFor(() => expect(mock.lineProps.filter(p => String(p.dataKey).startsWith('group'))).toHaveLength(4));
  const groupLines = mock.lineProps.filter(p => String(p.dataKey).startsWith('group'));
  const strokes = groupLines.map(p => p.stroke);
  expect(new Set(strokes).size).toBe(4);
});

test('all-tasks view provides a Show criterion bands toggle that toggles criterion lines on and off', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 9, 14, 12));
  mock.state.sessions = [
    { id: 'w-1', skill: 'writing', type: '1', date: '2026-10-11', practiceMode: 'timed' },
    { id: 'w-2', skill: 'writing', type: '2', date: '2026-10-12', practiceMode: 'timed' },
  ];
  mock.state.assessments = [
    {
      id: 'aw-1',
      sessionId: 'w-1',
      date: '2026-10-11T10:00:00.000Z',
      overall: '6.5',
      criteria: [
        { name: 'Task Achievement', score: '6.5' },
        { name: 'Coherence and Cohesion', score: '7.0' },
        { name: 'Lexical Resource', score: '6.5' },
        { name: 'Grammatical Range and Accuracy', score: '6.0' },
      ],
    },
    {
      id: 'aw-2',
      sessionId: 'w-2',
      date: '2026-10-12T10:00:00.000Z',
      overall: '7.0',
      criteria: [
        { name: 'Task Response', score: '7.0' },
        { name: 'Coherence and Cohesion', score: '7.0' },
        { name: 'Lexical Resource', score: '7.0' },
        { name: 'Grammatical Range and Accuracy', score: '6.5' },
      ],
    },
  ];
  render(<MemoryRouter initialEntries={['/progress?category=writing&range=30']}><ProgressPage /></MemoryRouter>);
  const toggle = await screen.findByRole('button', { name: 'Show criterion bands' });
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(mock.lineProps.some(p => ['TA', 'TR', 'CC', 'LR', 'GRA'].includes(String(p.dataKey)))).toBe(false);

  mock.lineProps = [];
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await waitFor(() => expect(mock.lineProps.some(p => ['TA', 'TR', 'CC', 'LR', 'GRA'].includes(String(p.dataKey)))).toBe(true));

  mock.lineProps = [];
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await waitFor(() => expect(mock.lineProps.some(p => ['TA', 'TR', 'CC', 'LR', 'GRA'].includes(String(p.dataKey)))).toBe(false));
});

test('keeps legacy attempts accessible with a countdown but hides unsupported estimates', () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-14T12:00:00Z'));
  mock.state = {
    ...mock.state,
    settings: { examTrack: 'academic', targetBand: '7.5', examDate: '2026-10-24' },
    examAttempts: [
      { id: 'ls-1', skill: 'listening', mode: 'mock', status: 'completed', score: 30, total: 40, completedAt: '2026-10-13T10:00:00Z' },
      { id: 'rd-1', skill: 'reading', mode: 'mock', status: 'completed', score: 30, total: 40, completedAt: '2026-10-13T11:00:00Z' },
    ],
    sessions: [
      { id: 'w-t1', skill: 'writing', type: '1', date: '2026-10-10T10:00:00Z' },
      { id: 'w-t2', skill: 'writing', type: '2', date: '2026-10-11T10:00:00Z' },
      { id: 'sp-1', skill: 'speaking', part: '2', date: '2026-10-12T10:00:00Z' },
    ],
    assessments: [
      { id: 'a-t1', sessionId: 'w-t1', skill: 'writing', date: '2026-10-10T12:00:00Z', overall: '6.0' },
      { id: 'a-t2', sessionId: 'w-t2', skill: 'writing', date: '2026-10-11T12:00:00Z', overall: '7.5' },
      { id: 'a-sp', sessionId: 'sp-1', skill: 'speaking', date: '2026-10-12T12:00:00Z', overall: '6.5' },
    ],
  };

  render(<MemoryRouter initialEntries={['/progress']}><ProgressPage /></MemoryRouter>);
  const card = screen.getByRole('region', { name: /IELTS Readiness/i });
  expect(card).toHaveClass('readiness-card');
  expect(card.querySelector('.section-head .readiness-overall')).toBeInTheDocument();
  expect(card.querySelector('.progress-metrics')).toBeInTheDocument();
  expect(card).toHaveTextContent('Listening');
  expect(card).toHaveTextContent('Reading');
  expect(card).toHaveTextContent('Writing');
  expect(card).toHaveTextContent('Speaking');
  expect(card).toHaveTextContent('30/40');
  expect(card).toHaveTextContent('A combined estimate needs all four skills');
  expect(card).toHaveTextContent(/10\s*days?/i);
  expect(card).not.toHaveTextContent(/below target|above target|on target/i);
});

test('progress.css styles .readiness-card, .readiness-overall, and scoped --chart-* dark-mode tokens', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const css = readFileSync(resolve(process.cwd(), 'src/styles/progress.css'), 'utf8');
  expect(css).toMatch(/\.readiness-card\b/);
  expect(css).toMatch(/\.readiness-overall\s*\{[^}]*flex-direction:\s*column/);
  expect(css).toMatch(/\.readiness-card\s*>\s*\.progress-metrics\s*\{[^}]*border-bottom:\s*0/);
  expect(css).toMatch(/--chart-indigo\s*:/);
  expect(css).toMatch(/--chart-plum\s*:/);
  expect(css).toMatch(/--chart-cyan\s*:/);
  expect(css).toMatch(/--chart-amber\s*:/);
  expect(css).toMatch(/--chart-slate\s*:/);
});

test('writing and speaking charts have zero color collisions across groupColors and criterion lines and render hollow chart dots', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 14, 12));

  mock.state.sessions = [
    { id: 'w-1', skill: 'writing', type: '1', date: '2026-10-11', practiceMode: 'timed' },
    { id: 'w-2', skill: 'writing', type: '2', date: '2026-10-12', practiceMode: 'timed' },
  ];
  mock.state.assessments = [
    {
      id: 'aw-1',
      sessionId: 'w-1',
      date: '2026-10-11T10:00:00.000Z',
      overall: '6.5',
      criteria: [
        { name: 'Task Achievement', score: '6.5' },
        { name: 'Coherence and Cohesion', score: '7.0' },
        { name: 'Lexical Resource', score: '6.5' },
        { name: 'Grammatical Range and Accuracy', score: '6.0' },
      ],
    },
    {
      id: 'aw-2',
      sessionId: 'w-2',
      date: '2026-10-12T10:00:00.000Z',
      overall: '7.0',
      criteria: [
        { name: 'Task Response', score: '7.0' },
        { name: 'Coherence and Cohesion', score: '7.0' },
        { name: 'Lexical Resource', score: '7.0' },
        { name: 'Grammatical Range and Accuracy', score: '6.5' },
      ],
    },
  ];
  const writingView = render(<MemoryRouter initialEntries={['/progress?category=writing&range=30']}><ProgressPage /></MemoryRouter>);
  const toggle = await screen.findByRole('button', { name: 'Show criterion bands' });
  mock.lineProps = [];
  fireEvent.click(toggle);
  await waitFor(() => expect(mock.lineProps.some(p => String(p.dataKey) === 'TA')).toBe(true));

  const groupLines = mock.lineProps.filter(p => String(p.dataKey).startsWith('group'));
  const criterionLines = mock.lineProps.filter(p => ['TA', 'TR', 'CC', 'LR', 'GRA'].includes(String(p.dataKey)));
  expect(groupLines.length).toBeGreaterThanOrEqual(2);
  expect(criterionLines).toHaveLength(5);
  expect(new Set(criterionLines.map(p => p.stroke)).size).toBe(5);
  const groupStrokeSet = new Set(groupLines.map(p => p.stroke));
  for (const cLine of criterionLines) {
    expect(groupStrokeSet.has(cLine.stroke)).toBe(false);
  }
  for (const gLine of groupLines) {
    expect(gLine.dot).toEqual({ r: 4, fill: 'var(--sheet)', strokeWidth: 2 });
    expect(gLine.activeDot).toEqual({ r: 6, fill: 'var(--sheet)', strokeWidth: 2 });
  }
  writingView.unmount();

  mock.lineProps = [];
  const singleTaskView = render(<MemoryRouter initialEntries={['/progress?category=writing&range=30&task=2']}><ProgressPage /></MemoryRouter>);
  await waitFor(() => expect(mock.lineProps.some(p => String(p.dataKey) === 'overall')).toBe(true));
  const overallLine = mock.lineProps.find(p => String(p.dataKey) === 'overall')!;
  expect(overallLine.dot).toEqual({ r: 4, fill: 'var(--sheet)', strokeWidth: 2 });
  expect(overallLine.activeDot).toEqual({ r: 6, fill: 'var(--sheet)', strokeWidth: 2 });
  singleTaskView.unmount();
});

test('speaking criterion chart renders PR line for speaking-3 audio_assessed=true and omits PR for speaking-2', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 14, 12));

  mock.state.sessions = [{ id: 'sp-2', skill: 'speaking', part: '2', date: '2026-10-12', practiceMode: 'timed' }];
  mock.state.assessments = [
    {
      id: 'asp-2',
      sessionId: 'sp-2',
      skill: 'speaking',
      reviewContractVersion: 'speaking-2',
      date: '2026-10-12T10:00:00.000Z',
      overall: '6.5',
      inventedPronunciation: true,
      criteria: [
        { name: 'Fluency and Coherence', score: '6.5' },
        { name: 'Lexical Resource', score: '6.5' },
        { name: 'Grammatical Range and Accuracy', score: '6.0' },
        { name: 'Pronunciation', score: '7.5' },
      ],
    },
  ];
  const sp2View = render(<MemoryRouter initialEntries={['/progress?category=speaking&range=30']}><ProgressPage /></MemoryRouter>);
  const sp2Toggle = await screen.findByRole('button', { name: 'Show criterion bands' });
  mock.lineProps = [];
  fireEvent.click(sp2Toggle);
  await waitFor(() => expect(mock.lineProps.some(p => String(p.dataKey) === 'FC')).toBe(true));
  expect(mock.lineProps.some(p => String(p.dataKey) === 'PR')).toBe(false);
  sp2View.unmount();

  mock.state.sessions = [{ id: 'sp-3', skill: 'speaking', part: '2', date: '2026-10-13', practiceMode: 'timed', audioAssessed: true }];
  mock.state.assessments = [
    {
      id: 'asp-3',
      sessionId: 'sp-3',
      skill: 'speaking',
      reviewContractVersion: 'speaking-3',
      audioAssessed: true,
      inventedPronunciation: false,
      date: '2026-10-13T10:00:00.000Z',
      overall: '7.0',
      criteria: [
        { name: 'Fluency and Coherence', score: '7.0' },
        { name: 'Lexical Resource', score: '7.0' },
        { name: 'Grammatical Range and Accuracy', score: '6.5' },
        { name: 'Pronunciation', score: '7.5' },
      ],
    },
  ];
  render(<MemoryRouter initialEntries={['/progress?category=speaking&range=30']}><ProgressPage /></MemoryRouter>);
  const sp3Toggle = await screen.findByRole('button', { name: 'Show criterion bands' });
  mock.lineProps = [];
  fireEvent.click(sp3Toggle);
  await waitFor(() => expect(mock.lineProps.some(p => String(p.dataKey) === 'PR')).toBe(true));
});

test.each([['2026-11-02', 'q', 'Changed', 1], ['2026-11-04', 'q', 'Changed', 0],
  ['2026-11-02', 'q2', 'Changed', 0], ['2026-11-02', 'q', 'Original', 0]] as const)(
  'feedback before a changed rewrite is required for the loop %s %s %s', (date, questionId, essay, count) => {
    mock.state.sessions = [
      { id: 'a', assessmentId: 'report', skill: 'writing', date: '2026-11-01', questionId: 'q', type: '1', essay: 'Original' },
      { id: 'b', parentSessionId: 'a', skill: 'writing', date: '2026-11-03', questionId, type: '1', essay },
    ];
    mock.state.assessments = [{ id: 'report', sessionId: 'a', date, questionId: 'q' }];
    render(<MemoryRouter initialEntries={['/progress?category=writing&range=all']}><ProgressPage /></MemoryRouter>);
    expect(screen.getByText('Feedback followed by practice').parentElement?.querySelector('strong')).toHaveTextContent(String(count));
  });
