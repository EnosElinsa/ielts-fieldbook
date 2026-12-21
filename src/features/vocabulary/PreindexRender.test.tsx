import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import * as formatModule from '../../lib/format';
import { AssessmentDetailPage } from '../review/AssessmentDetailPage';
import { SpeakingBankPage } from '../speaking/SpeakingBankPage';
import { ReviewPage } from '../review/ReviewPage';
import { StoriesPage } from '../speaking/StoriesPage';

type TestPreindexFb = {
  activeSkill: string;
  state: {
    questions: unknown[];
    speakingTopics: Array<Record<string, unknown>>;
    sessions: Array<Record<string, unknown>>;
    assessments: Array<Record<string, unknown>>;
    errors: Array<Record<string, unknown>>;
    stories: Array<Record<string, unknown>>;
    drafts: Record<string, unknown>;
    settings: { favoriteQuestions: string[] };
  };
  toast: ReturnType<typeof vi.fn>;
  downloadFile: ReturnType<typeof vi.fn>;
  startTargetedPractice: ReturnType<typeof vi.fn>;
  setEditingVocabularyId: ReturnType<typeof vi.fn>;
  setVocabularySeed: ReturnType<typeof vi.fn>;
  setEditingStoryId: ReturnType<typeof vi.fn>;
  setStoryPresetTopicIds: ReturnType<typeof vi.fn>;
  openModal: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
};

const mocks = vi.hoisted(() => ({
  fb: null as unknown as TestPreindexFb,
  owner: 'preindex-user',
}));

vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../storage/remote', () => ({ accountId: () => mocks.owner }));

function trackArrayReads<T>(items: T[]) {
  let elementReads = 0;
  let methodCalls = 0;
  const countedProps = new Set<PropertyKey>(['filter', 'some', 'find', 'forEach', 'map', 'reduce', Symbol.iterator]);
  const proxy = new Proxy(items, {
    get(target, prop, receiver) {
      if (countedProps.has(prop)) {
        methodCalls += 1;
      } else if (typeof prop === 'string' && /^\d+$/.test(prop)) {
        elementReads += 1;
      }
      return Reflect.get(target, prop, receiver);
    },
  });
  return { proxy, stats: () => ({ elementReads, methodCalls }) };
}

beforeEach(() => {
  mocks.owner = 'preindex-user';
  mocks.fb = {
    activeSkill: 'writing',
    state: {
      questions: [],
      speakingTopics: [],
      sessions: [],
      assessments: [],
      errors: [],
      stories: [],
      drafts: {},
      settings: { favoriteQuestions: [] },
    },
    toast: vi.fn(),
    downloadFile: vi.fn(),
    startTargetedPractice: vi.fn(),
    setEditingVocabularyId: vi.fn(),
    setVocabularySeed: vi.fn(),
    setEditingStoryId: vi.fn(),
    setStoryPresetTopicIds: vi.fn(),
    openModal: vi.fn(),
    persistNow: vi.fn(async () => true),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('AssessmentDetailPage Lines splits summary markdown once (O(N)) rather than re-splitting per line', () => {
  const lineCount = 120;
  const summary = Array.from({ length: lineCount }, (_, i) => `Feedback paragraph line ${i}`).join('\n');
  mocks.fb.state.assessments = [{
    id: 'ass-1',
    skill: 'writing',
    date: '2026-12-08T10:00:00Z',
    overall: '7.0',
    summary,
    criteria: [],
    nextExercise: '',
  }];
  const splitSpy = vi.spyOn(formatModule, 'markdownLines');

  render(
    <MemoryRouter initialEntries={['/review/ass-1']}>
      <Routes>
        <Route path="/review/:id" element={<AssessmentDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );

  expect(screen.getByText(/^Feedback paragraph line 0$/)).toBeInTheDocument();
  expect(splitSpy).toHaveBeenCalledTimes(1);
});

test('SpeakingBankPage pre-indexes sessions and stories in O(S+T) instead of scanning per topic', () => {
  const topics = Array.from({ length: 120 }, (_, i) => ({
    id: `topic-${i}`,
    part: (i % 2) + 1,
    title: `Topic ${i}`,
    questions: [`Question ${i}`],
    cueCard: `Cue ${i}`,
  }));
  const rawSessions = Array.from({ length: 160 }, (_, i) => ({
    id: `sess-${i}`,
    skill: 'speaking',
    questionId: `topic-${i % 120}`,
    assessmentId: i % 3 === 0 ? `ass-${i}` : null,
    date: '2026-12-08T10:00:00Z',
  }));
  const rawStories = Array.from({ length: 120 }, (_, i) => ({
    id: `story-${i}`,
    title: `Story ${i}`,
    topicIds: [`topic-${i}`],
    tags: [],
  }));

  const trackedSessions = trackArrayReads(rawSessions);
  const trackedStories = trackArrayReads(rawStories);
  mocks.fb.state.speakingTopics = topics;
  mocks.fb.state.sessions = trackedSessions.proxy;
  mocks.fb.state.stories = trackedStories.proxy;

  render(
    <MemoryRouter initialEntries={['/speak/questions']}>
      <SpeakingBankPage />
    </MemoryRouter>,
  );

  expect(screen.getByText('120 topics')).toBeInTheDocument();
  // Linear pre-index scans sessions/stories O(1) times rather than 240+ times per topic.
  expect(trackedSessions.stats().methodCalls).toBeLessThanOrEqual(8);
  expect(trackedStories.stats().methodCalls).toBeLessThanOrEqual(8);
  expect(trackedSessions.stats().elementReads).toBeLessThan(rawSessions.length * 8);
  expect(trackedStories.stats().elementReads).toBeLessThan(rawStories.length * 8);
});

test('ReviewPage pre-indexes sessions and assessments instead of O(N^2) per-row lookups', () => {
  const rawSessions = Array.from({ length: 120 }, (_, i) => ({
    id: `w-sess-${i}`,
    skill: 'writing',
    questionId: `q-${i}`,
    name: `Task ${i}`,
    date: `2026-12-08T00:${String(i % 60).padStart(2, '0')}:00Z`,
    assessmentId: `w-ass-${i}`,
    essay: 'Sample essay',
  }));
  const rawAssessments = Array.from({ length: 120 }, (_, i) => ({
    id: `w-ass-${i}`,
    skill: 'writing',
    sessionId: `w-sess-${i}`,
    date: `2026-12-08T01:${String(i % 60).padStart(2, '0')}:00Z`,
    overall: '6.5',
    task: `Task ${i}`,
  }));
  const errors = Array.from({ length: 120 }, (_, i) => ({
    id: `err-${i}`,
    code: 'TA-1',
    text: `Error ${i}`,
    sourceSessionId: `w-sess-${i}`,
    sourceAssessmentId: `w-ass-${i}`,
    resolved: false,
  }));

  const trackedSessions = trackArrayReads(rawSessions);
  const trackedAssessments = trackArrayReads(rawAssessments);
  mocks.fb.state.sessions = trackedSessions.proxy;
  mocks.fb.state.assessments = trackedAssessments.proxy;
  mocks.fb.state.errors = errors;

  render(
    <MemoryRouter initialEntries={['/review?skill=writing']}>
      <ReviewPage />
    </MemoryRouter>,
  );

  expect(trackedSessions.stats().methodCalls).toBeLessThanOrEqual(10);
  expect(trackedAssessments.stats().methodCalls).toBeLessThanOrEqual(10);
  expect(trackedSessions.stats().elementReads).toBeLessThan(rawSessions.length * 10);
  expect(trackedAssessments.stats().elementReads).toBeLessThan(rawAssessments.length * 10);
});

test('StoriesPage pre-indexes linked story topicIds instead of scanning stories for each Part 2 topic', () => {
  const topics = Array.from({ length: 120 }, (_, i) => ({
    id: `p2-topic-${i}`,
    part: 2,
    title: `Part 2 Topic ${i}`,
  }));
  const rawStories = Array.from({ length: 120 }, (_, i) => ({
    id: `story-${i}`,
    title: `My story ${i}`,
    topicIds: [`p2-topic-${i}`],
    tags: ['travel'],
    people: 'Alex',
    place: 'London',
    time: 'Last year',
    event: 'Visited museum',
    feeling: 'Inspired',
  }));

  const trackedStories = trackArrayReads(rawStories);
  mocks.fb.state.speakingTopics = topics;
  mocks.fb.state.stories = trackedStories.proxy;

  render(
    <MemoryRouter initialEntries={['/stories']}>
      <StoriesPage />
    </MemoryRouter>,
  );

  expect(screen.getByText('My story 0')).toBeInTheDocument();
  expect(trackedStories.stats().methodCalls).toBeLessThanOrEqual(8);
  expect(trackedStories.stats().elementReads).toBeLessThan(rawStories.length * 8);
});

test('senseDiagrams pre-indexes entries by entryId Map for O(1) lookup without linear scan', async () => {
  const diagramsMod = await import('../../domain/vocabulary/senseDiagrams');
  const loaded = await diagramsMod.loadVocabularySenseDiagrams();
  expect(loaded.length).toBeGreaterThan(0);
  const byEntryId = diagramsMod.getVocabularySenseDiagramsByEntryId();
  expect(byEntryId).toBeInstanceOf(Map);
  const sample = loaded[0];
  expect(byEntryId.get(sample.entryId)?.some(row => row.senseId === sample.senseId)).toBe(true);
  const resolved = {
    entry: { id: sample.entryId, term: sample.term, senses: [{ id: sample.senseId, definition: sample.definition, pos: sample.pos, example: '' }] },
    sense: { id: sample.senseId, definition: sample.definition, pos: sample.pos, example: '' },
  } as Parameters<typeof diagramsMod.getLoadedVocabularySenseDiagram>[0];
  expect(diagramsMod.getLoadedVocabularySenseDiagram(resolved)).toMatchObject({
    entryId: sample.entryId,
    senseId: sample.senseId,
  });
});
