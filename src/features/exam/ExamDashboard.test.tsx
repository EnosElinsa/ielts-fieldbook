import { selectChoice } from '../../../tests/selectChoice';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { dateKey, emptyState } from '../../domain';
import type { ExamAttempt, IntensiveSession } from '../../domain/exam/types';
import type { StudyPlan } from '../../domain/plans';
import type { StudyState } from '../../domain/state';
import { TodayPage } from '../today/TodayPage';
import { ProgressPage } from '../progress/ProgressPage';

type MockExamDashboardState = Omit<StudyState, 'examAttempts' | 'intensiveSessions' | 'plans'> & {
  examAttempts: Array<Partial<ExamAttempt>>;
  intensiveSessions: Array<Partial<IntensiveSession>>;
  plans: Array<Partial<StudyPlan>>;
};

const mock = vi.hoisted(() => ({ state: null as unknown as MockExamDashboardState, skill: 'reading' }));
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => ({ state: mock.state, activeSkill: mock.skill, ensureUnifiedPlans: async () => true, startPlan: vi.fn().mockResolvedValue(true), openModal: vi.fn() }) }));
vi.mock('./useExamCatalog', () => ({ QUESTION_TYPE_NAMES: { multiple: 'Choose multiple' }, examClock: (seconds: number) => `${seconds}s`, useExamCatalog: () => ({ catalog: { papers: [], sections: [] }, loading: false, error: '', reload: vi.fn() }) }));
afterEach(cleanup);
const stamp = new Date().toISOString();
function state() { mock.state = emptyState() as MockExamDashboardState; mock.skill = 'reading'; return mock.state; }

test('reading progress shows weighted marks and retained type evidence without writing bands', () => {
  const data = state();
  data.examAttempts = [{ id: 'attempt', skill: 'reading', sectionIds: ['s'], status: 'completed', mode: 'practice', startedAt: stamp, completedAt: stamp, updatedAt: stamp, score: 1, total: 2, elapsedSeconds: 120, results: { q: false }, earnedPoints: { q: 1 }, questionTypes: { q: 'multiple' }, questionSnapshot: [{ id: 'q', points: 2 } as unknown as ExamAttempt['questionSnapshot'] extends Array<infer Q> ? Q : never], errorReasons: { q: 'Missed paraphrase' } }];
  render(<MemoryRouter initialEntries={['/progress?category=reading']}><ProgressPage /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: 'Reading accuracy' })).toBeInTheDocument();
  expect(screen.getByText('50%')).toBeInTheDocument();
  expect(screen.getByRole('row', { name: /Choose multiple.*1.*2.*50%/ })).toBeInTheDocument();
  expect(screen.queryByText('Band trend')).not.toBeInTheDocument();
  expect(screen.getByText('Missed paraphrase')).toBeInTheDocument();
});
test('unified today retains a bound due sentence regardless of the current skill', () => {
  const data = state(); mock.skill = 'listening';
  data.intensiveSessions = [{ id: 'i', sectionId: 's', sentenceId: 'line', completedAt: stamp, nextReviewAt: '2026-01-01T00:00:00Z', updatedAt: stamp, stage: 6, replayCount: 2, dictationResult: 'partial' }];
  data.plans=[{id:'due',skill:'listening',kind:'listening-intensive',dateKey:dateKey(stamp),status:'pending',title:'Listening - Due sentence',estimatedMinutes:20,target:{type:'intensive',sectionId:'s',sentenceId:'line'} as StudyPlan['target']}];
  render(<MemoryRouter><TodayPage /></MemoryRouter>);
  expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Listening - Due sentence' })).toBeInTheDocument();
  expect(screen.queryByText(/Export the file, score it outside Fieldbook/)).not.toBeInTheDocument();
});
test('reading today resumes a paused mock using its original attempt ID', () => {
  const data = state();
  data.examAttempts = [{ id: 'paused', skill: 'reading', sourceId: 'paper', sectionIds: ['s'], mode: 'mock', status: 'paused', updatedAt: stamp }];
  render(<MemoryRouter><TodayPage /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Resume' })).toHaveAttribute('href', '/reading/mock/paper?attempt=paused&returnTo=%2F%23exam-attempt-paused');
});

test('today retains wrong-only retry scope when resuming an existing part', () => {
  const data = state();
  data.examAttempts = [{ id: 'retry', skill: 'reading', sourceId: 's', sectionIds: ['s'], mode: 'practice', status: 'paused', updatedAt: stamp, retryOfAttemptId: 'original' }];
  render(<MemoryRouter><TodayPage /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Resume' })).toHaveAttribute('href', '/reading/s?attempt=retry&retry=original&returnTo=%2F%23exam-attempt-retry');
});

test('progress defaults to all attempts and separates known independent, unknown and checked histories', async () => {
  const data = state();
  const base = { skill: 'reading' as const, sectionIds: ['s'], status: 'completed' as const, startedAt: stamp, completedAt: stamp, updatedAt: stamp, total: 2, elapsedSeconds: 120, errorReasons: {}, results: {}, earnedPoints: {}, questionTypes: {} };
  data.examAttempts = [{ ...base, id: 'legacy', mode: 'practice', score: 1 }, { ...base, id: 'practice', mode: 'practice', score: 1, answerRevealed: false, hintsEnabled: false, checkedQuestionIds: [] }, { ...base, id: 'supported', mode: 'practice', answerRevealed: true, score: 2 }, { ...base, id: 'mock', mode: 'mock', score: 0, answerRevealed: false, hintsEnabled: false, checkedQuestionIds: [] }];
  render(<MemoryRouter initialEntries={['/progress?category=reading']}><ProgressPage /></MemoryRouter>);
  expect(screen.getByRole('combobox', { name: 'View' })).toHaveTextContent('All attempts');
  expect(screen.getAllByText('1 / 2').length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText('0 / 2').length).toBeGreaterThanOrEqual(1);
  expect(screen.getByText('2 / 2')).toBeInTheDocument();
  expect(screen.getByText(/help unknown/)).toBeInTheDocument();
  await selectChoice(screen.getByRole('combobox', { name: 'Answer support' }), 'Unassisted');
  expect(screen.queryByText(/help unknown/)).not.toBeInTheDocument();
  expect(screen.queryByText('2 / 2')).not.toBeInTheDocument();
  await selectChoice(screen.getByRole('combobox', { name: 'View' }), 'Practice only');
  expect(screen.getAllByText('1 / 2')).toHaveLength(2);
  expect(screen.queryByText('0 / 2')).not.toBeInTheDocument();
  await selectChoice(screen.getByRole('combobox', { name: 'Answer support' }), 'Answers checked');
  expect(screen.getAllByText('2 / 2')).toHaveLength(2);
  await selectChoice(screen.getByRole('combobox', { name: 'Answer support' }), 'Unassisted');
  await selectChoice(screen.getByRole('combobox', { name: 'View' }), 'Mocks only');
  expect(screen.getAllByText('0 / 2')).toHaveLength(2);
});
