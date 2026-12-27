import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { createElement as h } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createEmptyCard } from 'ts-fsrs';
import { IconButton } from '../../src/components/IconButton';
import { practiceKeyboard } from '../../src/features/vocabulary/practiceKeyboard';
import { VocabularyPracticePage } from '../../src/features/vocabulary/VocabularyPracticePage';
import { VocabularyPracticeSession } from '../../src/features/vocabulary/VocabularyPracticeSession';
import { VocabularyModal } from '../../src/features/vocabulary/VocabularyModal';
import { VocabularyImportModal } from '../../src/features/vocabulary/VocabularyImportModal';
import { preloadRoute } from '../../src/routePreload';
import type { VocabularyPracticeSession as VocabularyPracticeSessionRecord } from '../../src/domain/vocabulary/session';
import type { ReviewCard, VocabularyEntry } from '../../src/domain/vocabulary/types';

type PracticeController = Parameters<typeof VocabularyPracticeSession>[0]['controller'];
type PracticeTestState = {
  vocabulary: VocabularyEntry[];
  vocabularyStates: Record<string, unknown>[];
  vocabularyReviews: Record<string, unknown>[];
  vocabularyEvidence: Record<string, unknown>[];
  vocabularySessions: Record<string, unknown>[];
  vocabularyActivities: Record<string, unknown>[];
  wordbookProgress: Record<string, unknown>[];
  wordbookEnrollments: Record<string, unknown>[];
  vocabularyImportBatches: Record<string, unknown>[];
  settings: { vocabulary?: Record<string, unknown> };
};

const mocks = vi.hoisted(() => ({
  fb: null as unknown as {
    modal: string | null;
    editingVocabularyId: string | null;
    vocabularySeed: unknown;
    state: PracticeTestState;
    stateRef: { current: PracticeTestState };
    toast: ReturnType<typeof vi.fn>;
    closeModal: ReturnType<typeof vi.fn>;
    setEditingVocabularyId: ReturnType<typeof vi.fn>;
    setVocabularySeed: ReturnType<typeof vi.fn>;
    persistNow: ReturnType<typeof vi.fn>;
    saveVocabularyPreferences: ReturnType<typeof vi.fn>;
    persistVocabularySession: ReturnType<typeof vi.fn>;
    persistVocabularyImport: ReturnType<typeof vi.fn>;
  },
  owner: 'owner-1' as string | null,
  player: { play: vi.fn(), stop: vi.fn() },
  importMerge: vi.fn(),
}));

vi.mock('../../src/context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../src/storage/remote', () => ({ accountId: () => mocks.owner }));
vi.mock('../../src/features/vocabulary/playback', () => ({ createVocabularyPlayback: () => mocks.player }));
vi.mock('../../src/features/vocabulary/VocabularyNav', () => ({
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
  mocks.importMerge.mockReset().mockImplementation((draft: { vocabularyImportBatches: unknown[] }) => {
    draft.vocabularyImportBatches.push({ id: 'batch-1' });
    return { imported: 1 };
  });
  const state = makeVocabularyState() as unknown as PracticeTestState;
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
    const preparedState = mocks.fb.persistVocabularySession.mock.calls[0][0] as { vocabularyReviews: { entryId: string; durationMs: number }[] };
    const secondReview = preparedState.vocabularyReviews.find((r) => r.entryId === 'entry-1')!;
    expect(secondReview.durationMs).toBeLessThan(3000);
  });

  test('does not finalize partial typed answers on blur and renders safely when currentCard is missing', () => {
    const finalizeAnswer = vi.fn();
    const state = makeVocabularyState();
    const entry = state.vocabulary[0] as unknown as VocabularyEntry;
    const card = {
      id: 'card-1',
      entryId: entry.id,
      senseId: entry.senses[0].id,
      mode: 'definition',
      entry,
      sources: entry.sources,
      dueAt: '2020-01-01',
      scheduledDueAt: '2020-01-01',
      wrong: false,
      overdue: false,
    } as unknown as ReviewCard;
    const baseSession = {
      id: 's1',
      mode: 'definition',
      preferences: { layout: 'cards', feedback: 'immediate', autoAdvance: false, accent: 'uk', speechRate: 1 },
      filter: {},
      cardIds: [{ id: card.id, entryId: card.entryId, senseId: card.senseId, mode: 'definition' }],
      answers: { [card.id]: { response: 'resil', answeredAt: '2026-10-10', durationMs: 0 } },
      index: 0,
      status: 'active',
      startedAt: '2026-10-10',
    } as unknown as VocabularyPracticeSessionRecord;
    const makeController = (override: Record<string, unknown> = {}): PracticeController => ({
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
    }) as unknown as PracticeController;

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
    const entry = state.vocabulary[0] as unknown as VocabularyEntry;
    const card = {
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
    } as unknown as ReviewCard;
    const session = {
      id: 's-dist',
      mode: 'distinction',
      preferences: { layout: 'cards', feedback: 'immediate', autoAdvance: false, accent: 'uk', speechRate: 1 },
      filter: {},
      cardIds: [{ id: card.id, entryId: card.entryId, senseId: card.senseId, mode: 'distinction' }],
      answers: {},
      index: 0,
      status: 'active',
      startedAt: '2026-10-10',
    } as unknown as VocabularyPracticeSessionRecord;
    const controller = {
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
    } as unknown as PracticeController;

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
  test('practiceKeyboard guards summary and anchor elements on Space and Enter while preserving background Space', () => {
    const play = vi.fn();
    const move = vi.fn();
    const finalize = vi.fn();
    const pause = vi.fn();
    const actions = { index: 0, count: 3, pageStart: 0, autoAdvance: false, move, finalize, play, pause };

    const container = document.createElement('div');
    const summary = document.createElement('summary');
    summary.textContent = 'Keyboard shortcuts';
    const link = document.createElement('a');
    link.href = '/vocabulary';
    link.textContent = 'Word details';
    container.append(summary, link);
    document.body.append(container);

    try {
      for (const el of [summary, link]) {
        for (const key of [' ', 'Enter']) {
          const preventDefault = vi.fn();
          const stopPropagation = vi.fn();
          practiceKeyboard(
            {
              key,
              target: el,
              currentTarget: container,
              defaultPrevented: false,
              altKey: false,
              ctrlKey: false,
              metaKey: false,
              shiftKey: false,
              nativeEvent: { isComposing: false, keyCode: 0 },
              preventDefault,
              stopPropagation,
            } as unknown as Parameters<typeof practiceKeyboard>[0],
            actions,
          );
          expect(preventDefault).not.toHaveBeenCalled();
        }
      }
      expect(play).not.toHaveBeenCalled();
      expect(move).not.toHaveBeenCalled();

      const bgPrevent = vi.fn();
      practiceKeyboard(
        {
          key: ' ',
          target: container,
          currentTarget: container,
          defaultPrevented: false,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          shiftKey: false,
          nativeEvent: { isComposing: false, keyCode: 0 },
          preventDefault: bgPrevent,
          stopPropagation: vi.fn(),
        } as unknown as Parameters<typeof practiceKeyboard>[0],
        actions,
      );
      expect(bgPrevent).toHaveBeenCalledOnce();
      expect(play).toHaveBeenCalledOnce();
    } finally {
      container.remove();
    }
  });

  test('VocabularyPracticeSession exposes feedback live region, progressbar ARIA, and typed buttons', () => {
    const state = makeVocabularyState();
    const entry = state.vocabulary[0] as unknown as VocabularyEntry;
    const card = {
      id: 'card-1',
      entryId: entry.id,
      senseId: entry.senses[0].id,
      mode: 'definition',
      entry,
      sources: entry.sources,
      dueAt: '2020-01-01',
      scheduledDueAt: '2020-01-01',
      wrong: false,
      overdue: false,
    } as unknown as ReviewCard;
    const session = {
      id: 's-aria',
      mode: 'definition',
      preferences: { layout: 'cards', feedback: 'immediate', autoAdvance: false, accent: 'uk', speechRate: 1 },
      filter: {},
      cardIds: Array.from({ length: 55 }, (_, i) => ({ id: `card-${i + 1}`, entryId: entry.id, senseId: entry.senses[0].id, mode: 'definition' })),
      answers: { 'card-1': { response: 'resilient', result: 'success', revealed: true, answeredAt: '2026-10-10', durationMs: 500 } },
      index: 0,
      status: 'active',
      startedAt: '2026-10-10',
    } as unknown as VocabularyPracticeSessionRecord;
    const controller = {
      preferences: session.preferences,
      mode: 'definition',
      cards: Array.from({ length: 55 }, (_, i) => ({ ...card, id: `card-${i + 1}` })),
      saving: false,
      audioStatus: '',
      audioBusy: false,
      audioNeedsChoice: false,
      looping: false,
      answered: 1,
      flagged: 0,
      count: 55,
      locked: false,
      currentIndex: 0,
      pageStart: 0,
      visibleCards: [{ card, index: 0 }],
      playCard: vi.fn(),
      updateAnswer: vi.fn(),
      finalizeAnswer: vi.fn(),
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
    } as unknown as PracticeController;

    const { container } = render(h(MemoryRouter, {}, h(VocabularyPracticeSession, { controller, session })));
    const feedback = container.querySelector('.practice-feedback');
    expect(feedback).not.toBeNull();
    expect(feedback).toHaveAttribute('role', 'status');
    expect(feedback).toHaveAttribute('aria-live', 'polite');

    const progress = screen.getByRole('progressbar', { name: 'Session progress' });
    expect(progress).toHaveAttribute('aria-valuemin', '0');
    expect(progress).toHaveAttribute('aria-valuemax', '55');
    expect(progress).toHaveAttribute('aria-valuenow', '1');

    const untypedButtons = [...container.querySelectorAll('button')].filter(btn => btn.getAttribute('type') !== 'button');
    expect(untypedButtons).toEqual([]);
  });

  test('IconButton automatically sets aria-hidden="true" on decorative SVG children', () => {
    render(
      h('div', {},
        h(IconButton, { label: 'Play audio', children: h('svg', { 'data-testid': 'decorative-svg' }) }),
        h(IconButton, { label: 'Meaningful icon', children: h('svg', { 'data-testid': 'labelled-svg', role: 'img', 'aria-label': 'Info' }) }),
      ),
    );
    expect(screen.getByTestId('decorative-svg')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('labelled-svg')).not.toHaveAttribute('aria-hidden', 'true');
  });
});

describe('VocabularyModal and VocabularyImportModal concurrency + skill persistence', () => {
  async function saveVocabularyDraft(): Promise<PracticeTestState> {
    fireEvent.click(screen.getByRole('button', { name: 'Save vocabulary' }));
    await waitFor(() => expect(mocks.fb.closeModal).toHaveBeenCalledTimes(1));
    return mocks.fb.persistNow.mock.calls[0][0];
  }

  test.each(['sense-0', 'new-lesson'])('VocabularyModal saves only tags when the lesson displays %s', async id => {
    const entry = mocks.fb.state.vocabulary[0];
    entry.enrichmentPending = false;
    entry.sources.push({ id: 'listening', type: 'listening', skill: 'listening' });
    const editSense = { ...entry.senses[0], id, definition: 'Able to recover.', example: 'The team proved resilient.', synonyms: ['tough'] };
    mocks.fb.vocabularySeed = { ...entry, editSense };
    const before = structuredClone(mocks.fb.state);
    render(h(VocabularyModal));
    expect(screen.getByLabelText('Example sentence')).toHaveValue(editSense.example);
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'academic; development' } });
    const draft = await saveVocabularyDraft();
    expect(draft.vocabulary[0]).toEqual({
      ...before.vocabulary[0], tags: ['academic', 'development'], updatedAt: expect.any(String),
    });
    expect(draft.vocabularyStates).toEqual(before.vocabularyStates);
    expect(mocks.fb.state).toEqual(before);
  });

  test('VocabularyModal keeps a secondary example blank and edits only that meaning after switching senses', async () => {
    const entry = mocks.fb.state.vocabulary[0];
    const secondary = { id: 'second', definition: 'Able to regain its shape.', example: '', pos: 'adjective' };
    entry.senses.push(secondary);
    const view = render(h(VocabularyModal));
    expect(screen.getByLabelText('Example sentence')).toHaveValue(entry.example);
    mocks.fb.vocabularySeed = { ...entry, editSense: secondary };
    view.rerender(h(VocabularyModal));
    expect(screen.getByLabelText('Example sentence')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Usage notes'), { target: { value: 'Used for materials.' } });
    const draft = await saveVocabularyDraft();
    expect(draft.vocabulary[0]).toMatchObject({
      meaning: entry.meaning, example: entry.example,
      senses: [entry.senses[0], { ...secondary, usage: 'Used for materials.', source: 'Personal note' }],
    });
  });

  test('VocabularyModal preserves intentional clears and untouched saved fields through a refresh', async () => {
    const entry = mocks.fb.state.vocabulary[0];
    const editSense = { ...entry.senses[0], definition: 'Able to recover.', synonyms: ['tough'] };
    mocks.fb.vocabularySeed = { ...entry, editSense };
    const view = render(h(VocabularyModal));
    fireEvent.change(screen.getByLabelText('Example sentence'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Synonyms'), { target: { value: '' } });
    const latest = structuredClone(mocks.fb.state);
    latest.vocabulary[0].senses[0].usage = 'My earlier note.';
    mocks.fb.state = mocks.fb.stateRef.current = latest;
    mocks.fb.vocabularySeed = { ...latest.vocabulary[0], editSense: { ...editSense } };
    view.rerender(h(VocabularyModal));
    const draft = await saveVocabularyDraft();
    expect(draft.vocabulary[0]).toMatchObject({
      meaning: entry.meaning, example: '',
      senses: [{ ...latest.vocabulary[0].senses[0], example: '', synonyms: [], source: 'Personal note' }],
    });
  });

  test('VocabularyModal adds an unsaved lesson under its own ID when its example is edited', async () => {
    const entry = mocks.fb.state.vocabulary[0];
    const editSense = { id: 'new-lesson', definition: 'Able to regain its shape.', example: '', pos: 'adjective' };
    mocks.fb.vocabularySeed = { ...entry, editSense };
    render(h(VocabularyModal));
    const example = 'The rubber is resilient.';
    fireEvent.change(screen.getByLabelText('Example sentence'), { target: { value: example } });
    const draft = await saveVocabularyDraft();
    expect(draft.vocabulary[0]).toMatchObject({
      meaning: entry.meaning, example: entry.example,
      senses: [entry.senses[0], { ...editSense, example, source: 'Personal note' }],
    });
  });

  test('VocabularyModal cannot submit a draft opened for another account', () => {
    render(h(VocabularyModal));
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'private' } });
    mocks.owner = 'owner-2';
    fireEvent.click(screen.getByRole('button', { name: 'Save vocabulary' }));
    expect(mocks.fb.persistNow).not.toHaveBeenCalled();
  });

  test('VocabularyModal associates Type and Source skill labels with FilterMenu combobox ids', () => {
    render(h(VocabularyModal));
    const typeLabel = screen.getByText('Type', { selector: 'label' });
    const typeCombo = screen.getByRole('combobox', { name: 'Vocabulary type' });
    expect(typeLabel.getAttribute('for')).toBeTruthy();
    expect(typeCombo).toHaveAttribute('id', typeLabel.getAttribute('for'));

    const skillLabel = screen.getByText('Source skill', { selector: 'label' });
    const skillCombo = screen.getByRole('combobox', { name: 'Source skill' });
    expect(skillLabel.getAttribute('for')).toBeTruthy();
    expect(skillCombo).toHaveAttribute('id', skillLabel.getAttribute('for'));
    expect(typeLabel.getAttribute('for')).not.toBe(skillLabel.getAttribute('for'));
  });
  test('VocabularyModal persists updated Source skill and guards against concurrent submits and account switches', async () => {
    let finishPersist!: (ok: boolean) => void;
    mocks.fb.persistNow.mockImplementation(() => new Promise<boolean>(resolve => { finishPersist = resolve; }));
    const user = userEvent.setup();
    const entry = mocks.fb.state.vocabulary[0];
    mocks.fb.vocabularySeed = { ...entry, editSense: { ...entry.senses[0], example: 'The team proved resilient.' } };
    render(h(VocabularyModal));

    await user.click(screen.getByRole('combobox', { name: 'Source skill' }));
    await user.click(await screen.findByRole('option', { name: 'Speaking' }));

    const saveButton = screen.getByRole('button', { name: 'Save vocabulary' });
    fireEvent.click(saveButton);
    fireEvent.click(saveButton);
    expect(mocks.fb.persistNow).toHaveBeenCalledTimes(1);
    const savedDraft = mocks.fb.persistNow.mock.calls[0][0];
    expect(savedDraft.vocabulary[0].sources[0].skill).toBe('speaking');
    expect(savedDraft.vocabulary[0].senses).toEqual(entry.senses);

    mocks.owner = 'owner-2';
    await act(async () => { finishPersist(true); });
    expect(mocks.fb.closeModal).not.toHaveBeenCalled();
    expect(mocks.fb.toast).not.toHaveBeenCalled();
  });

  test('VocabularyModal shows semicolon placeholders and prompts confirmation on dirty close only', async () => {
    const user = userEvent.setup();
    render(h(VocabularyModal));

    expect(screen.getByLabelText('Tags')).toHaveAttribute('placeholder', expect.stringContaining(';'));
    expect(screen.getByLabelText('Collocations')).toHaveAttribute('placeholder', expect.stringContaining(';'));
    expect(screen.getByLabelText('Synonyms')).toHaveAttribute('placeholder', expect.stringContaining(';'));
    expect(screen.getByLabelText('Antonyms')).toHaveAttribute('placeholder', expect.stringContaining(';'));

    // Clean close proceeds without confirmation
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Discard unsaved changes?' })).not.toBeInTheDocument();
    expect(mocks.fb.closeModal).toHaveBeenCalledTimes(1);

    mocks.fb.closeModal.mockClear();
    fireEvent.change(screen.getByLabelText('English definition'), { target: { value: 'Updated definition' } });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('dialog', { name: 'Discard unsaved changes?' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(mocks.fb.closeModal).toHaveBeenCalledTimes(1));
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
  test.each(['/review?skill=writing', '/review/?skill=speaking', '/review#recent'])('loads the review list for %s', async to => {
    expect(await preloadRoute(to)).toHaveProperty('ReviewPage');
  });
  test('keeps exact group routes with query parameters', async () => {
    expect(await preloadRoute('/vocabulary/wordbooks/book/groups/unit/words?task=1')).toHaveProperty('VocabularyGroupWordsPage');
  });
  test('preloads VocabularyPracticePage for /vocabulary/history/:sessionId while keeping /vocabulary/history on VocabularyPages', async () => {
    const detail = await preloadRoute('/vocabulary/history/session-123');
    const list = await preloadRoute('/vocabulary/history');
    expect(detail).toHaveProperty('VocabularyPracticePage');
    expect(list).toHaveProperty('VocabularyHistoryPage');
  });
});
