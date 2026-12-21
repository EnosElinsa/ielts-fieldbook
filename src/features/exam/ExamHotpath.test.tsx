import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { ExamAttempt, ExamCatalog, ExamQuestion } from '../../domain/exam/types';
import { ExamBankPage } from './ExamBankPage';
import { ExamPracticePage } from './ExamPracticePage';
import { questionPresentation } from './questionPresentation';
import { clearReadCache } from '../../lib/readCache';

type MockHotpathState = Record<string, unknown> & {
  examAttempts: Array<Partial<ExamAttempt>>;
  intensiveSessions: unknown[];
  plans: unknown[];
  settings: { favoriteExamSectionIds: string[]; examPractice: Record<string, unknown> };
};

type MockHotpathFieldbook = {
  state: MockHotpathState;
  stateRef: { current: MockHotpathState };
  setState: ReturnType<typeof vi.fn>;
  ensureAccountModule: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
};

const mocks = vi.hoisted(() => ({
  fb: null as unknown as MockHotpathFieldbook,
  owner: 'hotpath-user',
  catalog: null as unknown as ExamCatalog,
  recovery: new Map<string, unknown>(),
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
    writeExamRecovery: vi.fn((owner: string, key: string, data: unknown) => {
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
  const state: MockHotpathState = {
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
    setState: vi.fn((next: MockHotpathState) => { mocks.fb.state = next; mocks.fb.stateRef.current = next; }),
    ensureAccountModule: vi.fn().mockResolvedValue(undefined),
    persistNow: vi.fn(async (draft: MockHotpathState) => {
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

test('listening audioPosition 3s ticks do not trigger persistNow RPCs; lifecycle/pause/seek/submit/60s coarse flush do', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T10:00:00Z'));
  mocks.catalog = {
    schemaVersion: 1,
    papers: [{ id: 'paper-1', book: 8, test: 1, title: 'Cambridge 8 Test 1', provenance }],
    sections: [{
      id: 'sec-1',
      paperId: 'paper-1',
      skill: 'listening',
      part: 1,
      title: 'The city garden',
      questionTypes: ['gap'],
      questionCount: 1,
      sentences: [],
      status: 'ready',
      assetId: 'aud-1',
      provenance,
    }],
    passages: [],
    questions: [{
      id: 'q1',
      paperId: 'paper-1',
      sectionId: 'sec-1',
      skill: 'listening',
      number: 1,
      groupId: 'grp-1',
      type: 'gap',
      prompt: 'Question 1',
      instructions: 'Write ONE WORD.',
      stimulusHtml: '<p>Garden [1 _____].</p>',
      answer: '1990',
      maxWords: 1,
      provenance,
    }],
    assets: [{ id: 'aud-1', sectionId: 'sec-1', paperId: 'paper-1', kind: 'audio', storagePath: 'a.mp3', sourceUrl: '', duration: 1800, provenance }],
  };

  const view = render(
    <MemoryRouter initialEntries={['/listening/sec-1']}>
      <Routes>
        <Route path="/listening/:sectionId" element={<ExamPracticePage skill="listening" />} />
      </Routes>
    </MemoryRouter>,
  );

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  // Flush initial 1.5s autosave after session creation
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
  mocks.fb.persistNow.mockClear();

  const audio = view.container.querySelector('audio')!;
  expect(audio).not.toBeNull();

  // Simulate 20 x 3s ticks (60 seconds of ticks) within 10s wall clock -> 0 persistNow calls from 3s ticks
  for (let t = 3; t <= 57; t += 3) {
    audio.currentTime = t;
    fireEvent.timeUpdate(audio);
  }
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();

  // Advancing >= 60s wall clock while playing triggers at most 1 coarse audioPosition flush
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  audio.currentTime = 120;
  fireEvent.timeUpdate(audio);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
  expect(mocks.fb.persistNow).toHaveBeenCalledTimes(1);
  expect(mocks.fb.stateRef.current.examAttempts.at(-1)!.audioPosition).toBe(120);

  // Pause flushes latest position even after 1s tick() has fired since timeUpdate
  mocks.fb.persistNow.mockClear();
  audio.currentTime = 135;
  fireEvent.timeUpdate(audio);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  fireEvent.pause(audio);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
  expect(mocks.fb.persistNow).toHaveBeenCalledTimes(1);
  expect(mocks.fb.stateRef.current.examAttempts.at(-1)!.audioPosition).toBe(135);
  view.unmount();
});

test('tick() does not block 60s coarse audioPosition flush or mock visibilitychange audioPosition save', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-15T10:00:00Z'));
  mocks.catalog = {
    schemaVersion: 1,
    papers: [{ id: 'paper-1', book: 8, test: 1, title: 'Cambridge 8 Test 1', provenance }],
    sections: [1, 2, 3, 4].map(part => ({
      id: `sec-${part}`,
      paperId: 'paper-1',
      skill: 'listening',
      part,
      title: `Part ${part}`,
      questionTypes: ['gap'],
      questionCount: 1,
      sentences: [],
      status: 'ready',
      assetId: `aud-${part}`,
      provenance,
    })),
    passages: [],
    questions: [1, 2, 3, 4].map(part => ({
      id: `q${part}`,
      paperId: 'paper-1',
      sectionId: `sec-${part}`,
      skill: 'listening',
      number: part,
      groupId: `grp-${part}`,
      type: 'gap',
      prompt: `Question ${part}`,
      instructions: 'Write ONE WORD.',
      stimulusHtml: `<p>Detail [${part} _____].</p>`,
      answer: '1990',
      maxWords: 1,
      provenance,
    })),
    assets: [1, 2, 3, 4].map(part => ({
      id: `aud-${part}`,
      sectionId: `sec-${part}`,
      paperId: 'paper-1',
      kind: 'audio',
      storagePath: `a-${part}.mp3`,
      sourceUrl: '',
      duration: 600,
      provenance,
    })),
  };

  // First check practice 60s coarse flush when tick() runs between small increments
  const practiceView = render(
    <MemoryRouter initialEntries={['/listening/sec-1']}>
      <Routes>
        <Route path="/listening/:sectionId" element={<ExamPracticePage skill="listening" />} />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
  mocks.fb.persistNow.mockClear();
  const practiceAudio = practiceView.container.querySelector('audio')!;
  practiceAudio.currentTime = 40;
  fireEvent.timeUpdate(practiceAudio);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  practiceAudio.currentTime = 41;
  fireEvent.timeUpdate(practiceAudio);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
  expect(mocks.fb.persistNow).toHaveBeenCalledTimes(1);
  expect(mocks.fb.stateRef.current.examAttempts.at(-1)!.audioPosition).toBe(41);
  practiceView.unmount();

  // Next check mock visibilitychange after tick()
  mocks.fb.state.examAttempts = [];
  mocks.fb.stateRef.current = { ...mocks.fb.state };
  mocks.fb.persistNow.mockClear();
  const mockView = render(
    <MemoryRouter initialEntries={['/listening/mock/paper-1']}>
      <Routes>
        <Route path="/listening/mock/:paperId" element={<ExamPracticePage skill="listening" />} />
      </Routes>
    </MemoryRouter>,
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  fireEvent.click(screen.getByRole('button', { name: 'Start mock' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
  mocks.fb.persistNow.mockClear();
  const mockAudio = mockView.container.querySelector('audio')!;
  mockAudio.currentTime = 88;
  fireEvent.timeUpdate(mockAudio);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  fireEvent(document, new Event('visibilitychange'));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
  expect(mocks.fb.persistNow).toHaveBeenCalledTimes(1);
  expect(mocks.fb.stateRef.current.examAttempts.at(-1)!.audioPosition).toBe(88);
  visibility.mockRestore();
  mockView.unmount();
});

test('ExamPracticePage practice mode with a single sectionId loads only that section without full catalog', async () => {
  const examCatalog = await import('../../storage/examCatalog');
  vi.mocked(examCatalog.loadExamCatalog).mockClear();
  vi.mocked(examCatalog.loadExamSections).mockClear();

  render(
    <MemoryRouter initialEntries={['/reading/sec-1']}>
      <Routes>
        <Route path="/reading/:sectionId" element={<ExamPracticePage skill="reading" />} />
      </Routes>
    </MemoryRouter>,
  );

  await screen.findByRole('textbox', { name: 'Answer 1' });
  expect(examCatalog.loadExamSections).toHaveBeenCalledWith(['sec-1'], expect.anything());
  expect(examCatalog.loadExamCatalog).not.toHaveBeenCalled();
});
