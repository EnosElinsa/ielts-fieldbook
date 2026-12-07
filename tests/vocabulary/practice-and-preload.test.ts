import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { createElement as h } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createEmptyCard } from 'ts-fsrs';
import { VocabularyPracticePage } from '../../src/features/vocabulary/VocabularyPracticePage';
import { VocabularyPracticeSession } from '../../src/features/vocabulary/VocabularyPracticeSession';
import { VocabularyModal } from '../../src/features/vocabulary/VocabularyModal';
import { VocabularyImportModal } from '../../src/features/vocabulary/VocabularyImportModal';
import { preloadRoute } from '../../src/routePreload';

const mocks = vi.hoisted(() => ({
  fb: null as any,
  owner: 'owner-1' as string | null,
  player: { play: vi.fn(), stop: vi.fn() },
  importMerge: vi.fn(),
}));

vi.mock('../../src/context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../src/storage/remote', () => ({ accountId: () => mocks.owner }));
vi.mock('../../src/features/vocabulary/playback', () => ({ createVocabularyPlayback: () => mocks.player }));
vi.mock('../../src/features/vocabulary/VocabularyPages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/features/vocabulary/VocabularyPages')>()),
  VocabularyNavigation: () => h('nav', { 'aria-label': 'Vocabulary views' }),
}));
vi.mock('../../src/domain/vocabulary/import', () => ({
  parseVocabularyImport: () => ({ provider: 'csv', records: [{ term: 'resilient' }] }),
  previewVocabularyImport: () => ({
    matched: 0,
    imported: 1,
    duplicated: 0,
    missingEnrichment: 0,
    manualReviewRequired: 0,
    invalid: 0,
  }),
  mergeVocabularyImport: mocks.importMerge,
}));

function makeVocabularyState() {
  const vocabulary = ['resilient', 'sustainable'].map((term, index) => ({
    id: `entry-${index}`,
    term,
    category: 'word',
    tags: [],
    sources: [{ type: 'wordbook', id: 'b1:u1', bookId: 'b1', unitId: 'u1', skill: 'reading' }],
    senses: [
      {
        id: `sense-${index}`,
        definition: `Definition ${index}`,
        example: `A ${term} community.`,
        pos: 'adjective',
        distinctionTask: {
          prompt: `Choose the meaning of ${term}`,
          options: [`Option A ${index}`, `Option B ${index}`],
          answer: `Option A ${index}`,
          explanation: 'Explanation',
        },
      },
    ],
    meaning: `Definition ${index}`,
    example: `A ${term} community.`,
    createdAt: '2020-01-01',
    updatedAt: '2020-01-01',
  }));
  return {
    vocabulary,
    vocabularyStates: vocabulary.map((entry, index) => ({
      id: `state-${index}`,
      entryId: entry.id,
      senseId: entry.senses[0].id,
      cards: Object.fromEntries(['dictation', 'definition', 'cloze', 'synonym', 'distinction', 'production'].map(mode => [mode, createEmptyCard(new Date('2020-01-01'))])),
      dimensions: Object.fromEntries(['meaning', 'listening', 'spelling', 'usage'].map(d => [d, { successes: 0, failures: 0, partials: 0 }])),
      reviewCount: 0,
      wrong: { active: false, successesSinceFailure: 0, modes: {} },
    })),
    vocabularyReviews: [],
    vocabularyEvidence: vocabulary.map(entry => ({ entryId: entry.id, mode: 'dictation', verification: 'objective', result: 'success' })),
    vocabularySessions: [],
    vocabularyActivities: [],
    wordbookProgress: [],
    wordbookEnrollments: [],
    vocabularyImportBatches: [],
    settings: {},
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  window.scrollTo = vi.fn();
  localStorage.clear();
  sessionStorage.clear();
  mocks.owner = 'owner-1';
  mocks.player.play.mockReset().mockResolvedValue({ ok: true, source: 'speech', accent: 'uk', voice: 'Test UK' });
  mocks.player.stop.mockReset();
  mocks.importMerge.mockReset().mockImplementation((draft: any) => {
    draft.vocabularyImportBatches.push({ id: 'batch-1' });
    return { imported: 1 };
  });
  const state = makeVocabularyState();
  mocks.fb = {
    modal: 'vocabulary',
    editingVocabularyId: 'entry-0',
    vocabularySeed: null,
    state,
    stateRef: { current: state },
    toast: vi.fn(),
    closeModal: vi.fn(),
    setEditingVocabularyId: vi.fn(),
    setVocabularySeed: vi.fn(),
    persistNow: vi.fn(async () => true),
    saveVocabularyPreferences: vi.fn(async () => true),
    persistVocabularySession: vi.fn(async () => true),
    persistVocabularyImport: vi.fn(async () => true),
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('VocabularyPracticeSession & controller interactions', () => {
  test('per-card durationMs resets when focusing the next card instead of accumulating session time', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-10-10T10:00:00.000Z'));
    mocks.fb.state.settings.vocabulary = { autoPlay: false, layout: 'list', mode: 'definition' };
    render(
      h(MemoryRouter, { initialEntries: ['/vocabulary/review?mode=definition&dueOnly=false'] }, h(VocabularyPracticePage)),
    );
    const startButton = await screen.findByRole('button', { name: 'Start session' });
    await waitFor(() => expect(startButton).toBeEnabled());
    fireEvent.click(startButton);
    const firstInput = await screen.findByLabelText('Answer 1');
    const secondInput = await screen.findByLabelText('Answer 2');

    fireEvent.focus(firstInput);
    await act(async () => { vi.advanceTimersByTime(10_000); });
    fireEvent.change(firstInput, { target: { value: 'resilient' } });

    fireEvent.focus(secondInput);
    await act(async () => { vi.advanceTimersByTime(1_000); });
    fireEvent.change(secondInput, { target: { value: 'sustainable' } });

    fireEvent.click(screen.getByRole('button', { name: 'Submit session' }));
    await waitFor(() => expect(mocks.fb.persistVocabularySession).toHaveBeenCalled());
    const preparedState = mocks.fb.persistVocabularySession.mock.calls[0][0];
    const secondReview = preparedState.vocabularyReviews.find((r: any) => r.entryId === 'entry-1');
    expect(secondReview.durationMs).toBeLessThan(3000);
  });

  test('does not finalize partial typed answers on blur and renders safely when currentCard is missing', () => {
    const finalizeAnswer = vi.fn();
    const state = makeVocabularyState();
    const entry = state.vocabulary[0];
    const card: any = {
      id: 'card-1',
      entryId: entry.id,
      senseId: entry.senses[0].id,
      mode: 'definition',
      entry,
      dueAt: '2020-01-01',
      scheduledDueAt: '2020-01-01',
      wrong: false,
      overdue: false,
    };
    const baseSession: any = {
      id: 's1',
      mode: 'definition',
      preferences: { layout: 'cards', feedback: 'immediate', autoAdvance: false, accent: 'uk', speechRate: 1 },
      filter: {},
      cardIds: [{ id: card.id, entryId: card.entryId, senseId: card.senseId, mode: 'definition' }],
      answers: { [card.id]: { response: 'resil', answeredAt: '2026-10-10', durationMs: 0 } },
      index: 0,
      status: 'active',
      startedAt: '2026-10-10',
    };
    const makeController = (override: Record<string, unknown> = {}): any => ({
      preferences: baseSession.preferences,
      mode: 'definition',
      cards: [card],
      saving: false,
      audioStatus: '',
      audioBusy: false,
      audioNeedsChoice: false,
      looping: false,
      answered: 1,
      flagged: 0,
      count: 1,
      locked: false,
      currentIndex: 0,
      pageStart: 0,
      visibleCards: [{ card, index: 0 }],
      playCard: vi.fn(),
      updateAnswer: vi.fn(),
      finalizeAnswer,
      focusCard: vi.fn(),
      advance: vi.fn(),
      toggleFlag: vi.fn(),
      reportProduction: vi.fn(),
      submit: vi.fn(),
      registerAnswerField: vi.fn(),
      pauseSession: vi.fn(),
      replayCard: vi.fn(),
      toggleCurrentAudio: vi.fn(),
      toggleAudioLoop: vi.fn(),
      handleWorkbenchKeyDown: vi.fn(),
      saveError: '',
      modeRecoveryMessage: '',
      onDismissModeRecovery: vi.fn(),
      abandon: vi.fn(),
      ...override,
    });

    const view = render(h(VocabularyPracticeSession, { controller: makeController(), session: baseSession }));
    const input = screen.getByLabelText('Answer 1');
    fireEvent.focus(input);
    fireEvent.blur(input);
    expect(finalizeAnswer).not.toHaveBeenCalled();

    expect(() => {
      view.rerender(h(VocabularyPracticeSession, {
        controller: makeController({ cards: [], count: 0, answered: 0, visibleCards: [] }),
        session: { ...baseSession, cardIds: [] },
      }));
    }).not.toThrow();
  });

  test('distinction radio choices attach fieldRef and do not auto-lock on keyboard arrow changes until Enter', () => {
    const finalizeAnswer = vi.fn();
    const updateAnswer = vi.fn();
    const registerAnswerField = vi.fn();
    const state = makeVocabularyState();
    const entry = state.vocabulary[0];
    const card: any = {
      id: 'card-dist',
      entryId: entry.id,
      senseId: entry.senses[0].id,
      mode: 'distinction',
      entry,
      task: { prompt: 'Choose:', options: ['Option A 0', 'Option B 0'], acceptedAnswers: ['Option A 0'], explanation: 'Why' },
      dueAt: '2020-01-01',
      scheduledDueAt: '2020-01-01',
      wrong: false,
      overdue: false,
    };
    const session: any = {
      id: 's-dist',
      mode: 'distinction',
      preferences: { layout: 'cards', feedback: 'immediate', autoAdvance: false, accent: 'uk', speechRate: 1 },
      filter: {},
      cardIds: [{ id: card.id, entryId: card.entryId, senseId: card.senseId, mode: 'distinction' }],
      answers: {},
      index: 0,
      status: 'active',
      startedAt: '2026-10-10',
    };
    const controller: any = {
      preferences: session.preferences,
      mode: 'distinction',
      cards: [card],
      saving: false,
      audioStatus: '',
      audioBusy: false,
      audioNeedsChoice: false,
      looping: false,
      answered: 0,
      flagged: 0,
      count: 1,
      locked: false,
      currentIndex: 0,
      pageStart: 0,
      visibleCards: [{ card, index: 0 }],
      playCard: vi.fn(),
      updateAnswer,
      finalizeAnswer,
      focusCard: vi.fn(),
      advance: vi.fn(),
      toggleFlag: vi.fn(),
      reportProduction: vi.fn(),
      submit: vi.fn(),
      registerAnswerField,
      pauseSession: vi.fn(),
      replayCard: vi.fn(),
      toggleCurrentAudio: vi.fn(),
      toggleAudioLoop: vi.fn(),
      handleWorkbenchKeyDown: vi.fn(),
      saveError: '',
      modeRecoveryMessage: '',
      onDismissModeRecovery: vi.fn(),
      abandon: vi.fn(),
    };

    render(h(VocabularyPracticeSession, { controller, session }));

    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(registerAnswerField).toHaveBeenCalledWith(0, radios[0]);

    fireEvent.keyDown(radios[0], { key: 'ArrowDown' });
    fireEvent.click(radios[1]);
    expect(updateAnswer).toHaveBeenCalledWith(0, 'Option B 0');
    expect(finalizeAnswer).not.toHaveBeenCalled();

    fireEvent.keyDown(radios[1], { key: 'Enter' });
    expect(finalizeAnswer).toHaveBeenCalledWith(0);
  });
});

describe('VocabularyModal and VocabularyImportModal concurrency + skill persistence', () => {
  test('VocabularyModal persists updated Source skill and guards against concurrent submits and account switches', async () => {
    let finishPersist!: (ok: boolean) => void;
    mocks.fb.persistNow.mockImplementation(() => new Promise<boolean>(resolve => { finishPersist = resolve; }));
    const user = userEvent.setup();
    render(h(VocabularyModal));

    await user.click(screen.getByRole('combobox', { name: 'Source skill' }));
    await user.click(await screen.findByRole('option', { name: 'Speaking' }));

    const saveButton = screen.getByRole('button', { name: 'Save vocabulary' });
    fireEvent.click(saveButton);
    fireEvent.click(saveButton);
    expect(mocks.fb.persistNow).toHaveBeenCalledTimes(1);
    const savedDraft = mocks.fb.persistNow.mock.calls[0][0];
    expect(savedDraft.vocabulary[0].sources[0].skill).toBe('speaking');

    mocks.owner = 'owner-2';
    await act(async () => { finishPersist(true); });
    expect(mocks.fb.closeModal).not.toHaveBeenCalled();
    expect(mocks.fb.toast).not.toHaveBeenCalled();
  });

  test('VocabularyImportModal guards async file read and commit against account switching', async () => {
    mocks.fb.modal = 'vocabularyImport';
    let finishImport!: (ok: boolean) => void;
    mocks.fb.persistVocabularyImport.mockImplementationOnce(() => new Promise<boolean>(resolve => { finishImport = resolve; }));
    const user = userEvent.setup();
    render(h(VocabularyImportModal));
    await user.type(screen.getByRole('textbox', { name: 'CSV contents' }), 'term\nresilient');
    await user.click(screen.getByRole('button', { name: 'Preview import' }));
    await user.click(screen.getByRole('button', { name: 'Import vocabulary' }));
    expect(mocks.fb.persistVocabularyImport).toHaveBeenCalledTimes(1);

    mocks.owner = 'owner-2';
    await act(async () => { finishImport(true); });
    expect(mocks.fb.closeModal).not.toHaveBeenCalled();
    expect(mocks.fb.toast).not.toHaveBeenCalled();
  });
});

describe('routePreload', () => {
  test('preloads VocabularyPracticePage for /vocabulary/history/:sessionId while keeping /vocabulary/history on VocabularyPages', async () => {
    const detail = await preloadRoute('/vocabulary/history/session-123');
    const list = await preloadRoute('/vocabulary/history');
    expect(detail).toHaveProperty('VocabularyPracticePage');
    expect(list).toHaveProperty('VocabularyHistoryPage');
  });
});
