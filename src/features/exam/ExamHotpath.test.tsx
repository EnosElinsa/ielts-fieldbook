import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { ExamCatalog, ExamQuestion } from '../../domain/exam/types';
import { ExamBankPage } from './ExamBankPage';
import { ExamPracticePage } from './ExamPracticePage';
import { questionPresentation } from './questionPresentation';
import { clearReadCache } from '../../lib/readCache';

const mocks = vi.hoisted(() => ({
  fb: null as any,
  owner: 'hotpath-user',
  catalog: null as unknown as ExamCatalog,
  recovery: new Map<string, any>(),
}));

vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../storage/remote', () => ({ accountId: () => mocks.owner }));
vi.mock('../../storage/examCatalog', async importOriginal => ({
  ...(await importOriginal<typeof import('../../storage/examCatalog')>()),
  loadExamCatalog: vi.fn(async () => mocks.catalog),
  loadExamSections: vi.fn(async () => mocks.catalog),
  resolveExamAsset: vi.fn(async () => '/audio.mp3'),
}));
vi.mock('../../storage/examRecovery', async importOriginal => {
  const actual = await importOriginal<typeof import('../../storage/examRecovery')>();
  return {
    ...actual,
    readExamRecovery: (owner: string, key: string) => mocks.recovery.get(`${owner}:${key}`) ?? actual.readExamRecovery(owner, key),
    readExamRecoveries: (owner: string, scope: string) =>
      [...mocks.recovery].filter(([key]) => key === `${owner}:${scope}` || key.startsWith(`${owner}:${scope}:`)).map(([, data]) => structuredClone(data)),
    writeExamRecovery: vi.fn((owner: string, key: string, data: any) => {
      mocks.recovery.set(`${owner}:${key}`, structuredClone(data));
      return actual.writeExamRecovery(owner, key, data);
    }),
    clearExamRecovery: vi.fn((owner: string, key: string) => {
      mocks.recovery.delete(`${owner}:${key}`);
      actual.clearExamRecovery(owner, key);
    }),
  };
});

const provenance = {
  sourceUrl: 'https://example.org/source',
  sourceVersion: '1',
  fetchedAt: '2026-01-01',
  contentHash: 'hash',
  authorization: 'owned' as const,
};

const sampleCatalog: ExamCatalog = {
  schemaVersion: 1,
  papers: [{ id: 'paper-1', book: 8, test: 1, title: 'Cambridge 8 Test 1', provenance }],
  sections: [{
    id: 'sec-1',
    paperId: 'paper-1',
    skill: 'reading',
    part: 1,
    title: 'The city garden',
    questionTypes: ['gap'],
    questionCount: 1,
    sentences: [],
    status: 'ready',
    provenance,
  }],
  passages: [{ id: 'pas-1', sectionId: 'sec-1', title: 'The city garden', paragraphs: [{ id: 'A', text: 'The garden opened in 1990.' }], provenance }],
  questions: [{
    id: 'q1',
    paperId: 'paper-1',
    sectionId: 'sec-1',
    skill: 'reading',
    number: 1,
    groupId: 'grp-1',
    type: 'gap',
    prompt: 'Question 1 · Complete the marked gap in the text above.',
    instructions: 'Write ONE WORD AND/OR A NUMBER.',
    stimulusHtml: '<p>The city garden opened in [1 _____].</p>',
    answer: '1990',
    maxWords: 1,
    provenance,
  }],
  assets: [],
};

function makeTrappedState() {
  const accessedHeavy: string[] = [];
  const state: Record<string, any> = {
    examAttempts: [],
    intensiveSessions: [],
    plans: [],
    settings: { favoriteExamSectionIds: [], examPractice: {} },
  };
  for (const heavyKey of ['vocabulary', 'vocabularyEvidence', 'vocabularyReviews', 'sessions', 'assessments']) {
    const value = [{ id: `${heavyKey}-1` }];
    Object.defineProperty(state, heavyKey, {
      enumerable: true,
      configurable: true,
      get() {
        accessedHeavy.push(heavyKey);
        return value;
      },
    });
  }
  return { state, accessedHeavy };
}

beforeEach(() => {
  clearReadCache();
  localStorage.clear();
  sessionStorage.clear();
  mocks.catalog = structuredClone(sampleCatalog);
  mocks.owner = 'hotpath-user';
  mocks.recovery.clear();
  const { state } = makeTrappedState();
  mocks.fb = {
    state,
    stateRef: { current: state },
    setState: vi.fn((next: any) => { mocks.fb.state = next; mocks.fb.stateRef.current = next; }),
    ensureAccountModule: vi.fn().mockResolvedValue(undefined),
    persistNow: vi.fn(async (draft: any) => {
      mocks.fb.stateRef.current = draft;
      mocks.fb.state = draft;
      return true;
    }),
    toast: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('typing into an inline gap input in ExamPracticePage does not re-parse stimulus HTML with DOMParser per keystroke', async () => {
  const parseSpy = vi.spyOn(DOMParser.prototype, 'parseFromString');
  render(
    <MemoryRouter initialEntries={['/reading/sec-1']}>
      <Routes>
        <Route path="/reading/:sectionId" element={<ExamPracticePage skill="reading" />} />
      </Routes>
    </MemoryRouter>,
  );

  const input = await screen.findByRole('textbox', { name: 'Answer 1' });
  parseSpy.mockClear();

  for (const value of ['1', '19', '199', '1990']) {
    fireEvent.change(input, { target: { value } });
  }

  expect(input).toHaveValue('1990');
  expect(parseSpy).not.toHaveBeenCalled();
});

test('questionPresentation parses each shared groupId stimulus at most once across many questions', () => {
  const parseSpy = vi.spyOn(DOMParser.prototype, 'parseFromString');
  const questions: ExamQuestion[] = Array.from({ length: 20 }, (_, index) => ({
    id: `q-${index + 1}`,
    paperId: 'paper-1',
    sectionId: 'sec-1',
    skill: 'reading',
    number: index + 1,
    groupId: index < 10 ? 'group-a' : 'group-b',
    type: 'gap',
    prompt: `Question ${index + 1} · Complete the marked gap in the text above.`,
    instructions: 'Write ONE WORD ONLY.',
    stimulusHtml: index < 10 ? '<p>Group A [1 _____] [2 _____]</p>' : '<p>Group B [11 _____]</p>',
    answer: 'word',
    maxWords: 1,
    provenance,
  }));

  const presentation = questionPresentation(questions);
  expect(presentation).toHaveLength(20);
  expect(parseSpy.mock.calls.length).toBeLessThanOrEqual(2);
});

test('ExamBankPage favorite toggle and ExamPracticePage submit scope state clones without reading unrelated collections', async () => {
  const { state, accessedHeavy } = makeTrappedState();
  mocks.fb.state = state;
  mocks.fb.stateRef = { current: state };

  const bank = render(
    <MemoryRouter initialEntries={['/reading']}>
      <Routes>
        <Route path="/reading" element={<ExamBankPage skill="reading" />} />
      </Routes>
    </MemoryRouter>,
  );
  const favBtn = await screen.findByRole('button', { name: /favo/i });
  fireEvent.click(favBtn);
  expect(mocks.fb.persistNow).toHaveBeenCalledWith(expect.objectContaining({
    settings: expect.objectContaining({ favoriteExamSectionIds: ['sec-1'] }),
  }), { collections: ['profile'] });
  expect(accessedHeavy).toEqual([]);
  bank.unmount();

  const { state: practiceState, accessedHeavy: practiceAccessed } = makeTrappedState();
  mocks.fb.state = practiceState;
  mocks.fb.stateRef = { current: practiceState };
  mocks.fb.persistNow.mockClear();

  render(
    <MemoryRouter initialEntries={['/reading/sec-1']}>
      <Routes>
        <Route path="/reading/:sectionId" element={<ExamPracticePage skill="reading" />} />
        <Route path="/reading/review/:attemptId" element={<div>Review page</div>} />
      </Routes>
    </MemoryRouter>,
  );
  const input = await screen.findByRole('textbox', { name: 'Answer 1' });
  fireEvent.change(input, { target: { value: '1990' } });
  fireEvent.click(screen.getByRole('button', { name: /submit/i }));
  await screen.findByText('Review page');
  expect(practiceAccessed).toEqual([]);
});

test('1s clock ticks do not checkpoint recovery on every second, reading passage scroll buffers sessionStorage, and recovery flushes on unmount/save', async () => {
  vi.useFakeTimers();
  const examRecovery = await import('../../storage/examRecovery');
  const writeMock = vi.mocked(examRecovery.writeExamRecovery);
  const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');

  const view = render(
    <MemoryRouter initialEntries={['/reading/sec-1']}>
      <Routes>
        <Route path="/reading/:sectionId" element={<ExamPracticePage skill="reading" />} />
      </Routes>
    </MemoryRouter>,
  );

  // Let initial async catalog load & initial checkpoint settle.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  const input = screen.getByRole('textbox', { name: 'Answer 1' });

  // 1. 1s clock ticks must NOT call checkpointExamSession / writeExamRecovery every second.
  writeMock.mockClear();
  setItemSpy.mockClear();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3500);
  });
  expect(writeMock).not.toHaveBeenCalled();

  // 2. Buffered reading passage scroll must NOT flush sessionStorage synchronously per scroll event.
  const scrollContainer = view.container.querySelector('.exam-practice-source') as HTMLElement | null;
  expect(scrollContainer).not.toBeNull();
  for (let top = 20; top <= 120; top += 20) {
    Object.defineProperty(scrollContainer!, 'scrollTop', { value: top, configurable: true, writable: true });
    fireEvent.scroll(scrollContainer!);
  }
  const syncScrollWrites = setItemSpy.mock.calls.filter(([k]) => String(k).includes('source-scroll'));
  expect(syncScrollWrites).toHaveLength(0);

  // 3. Typing answers buffers writeExamRecovery / localStorage writes and flushes on unmount.
  setItemSpy.mockClear();
  writeMock.mockClear();
  for (const value of ['1', '19', '199', '1990']) {
    fireEvent.change(input, { target: { value } });
  }
  const syncRecoveryWrites = setItemSpy.mock.calls.filter(([k]) => String(k).startsWith('fieldbook-exam-recovery-v1:'));
  expect(syncRecoveryWrites).toHaveLength(0);

  view.unmount();
  const flushedRecoveryWrites = setItemSpy.mock.calls.filter(([k]) => String(k).startsWith('fieldbook-exam-recovery-v1:'));
  expect(flushedRecoveryWrites.length).toBeGreaterThanOrEqual(1);
});
