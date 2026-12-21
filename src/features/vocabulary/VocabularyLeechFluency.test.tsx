import { IDBFactory } from 'fake-indexeddb';
import { createEmptyCard, type CardInput } from 'ts-fsrs';
import type { VocabularyLeechState } from '../../domain/vocabulary/types';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { VocabularyPracticePage } from './VocabularyPracticePage';
import * as releasedVocabulary from '../../storage/vocabularyCatalog';

type TestLeechFb = {
  state: ReturnType<typeof makeState>;
  stateRef: { current: ReturnType<typeof makeState> };
  toast: ReturnType<typeof vi.fn>;
  loadVocabularyCatalog: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
  saveVocabularyPreferences: ReturnType<typeof vi.fn>;
  persistVocabularySession: ReturnType<typeof vi.fn>;
};

const { fb, player, owner } = vi.hoisted(() => ({
  fb: { current: null as unknown as TestLeechFb },
  player: { play: vi.fn(), stop: vi.fn() },
  owner: { current: 'account-one' as string | null },
}));

vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => fb.current }));
vi.mock('../../storage/remote', () => ({ accountId: () => owner.current }));
vi.mock('./playback', () => ({ createVocabularyPlayback: () => player }));
vi.mock('./VocabularyNav', () => ({ VocabularyNavigation: () => <nav aria-label="Vocabulary views" /> }));

function makeState() {
  const vocabulary = [
    {
      id: 'entry-0',
      term: 'affect',
      category: 'word',
      tags: [],
      sources: [{ type: 'personal', id: 'personal' }],
      senses: [{
        id: 'sense-0',
        definition: 'To influence or change something.',
        example: 'Noise can affect sleep.',
        pos: 'verb',
        distinctions: ['Affect is usually a verb; effect is usually a noun.'],
      }],
      meaning: 'To influence or change something.',
      example: 'Noise can affect sleep.',
      createdAt: '2020-01-01',
      updatedAt: '2020-01-01',
    },
    {
      id: 'entry-1',
      term: 'coherent',
      category: 'word',
      tags: [],
      sources: [{ type: 'personal', id: 'personal' }],
      senses: [{
        id: 'sense-1',
        definition: 'Logical and consistent.',
        example: 'A coherent argument.',
        pos: 'adjective',
      }],
      meaning: 'Logical and consistent.',
      example: 'A coherent argument.',
      createdAt: '2020-01-01',
      updatedAt: '2020-01-01',
    },
  ];
  const vocabularyStates = vocabulary.map((entry, index) => ({
    id: `state-${index}`,
    entryId: entry.id,
    senseId: entry.senses[0].id,
    cards: Object.fromEntries(
      ['dictation', 'definition', 'cloze', 'synonym', 'distinction', 'production'].map(mode => [
        mode,
        createEmptyCard(new Date(index === 0 ? '2099-01-02T00:00:00Z' : '2099-01-01T00:00:00Z')),
      ]),
    ) as Record<string, CardInput>,
    dimensions: Object.fromEntries(['meaning', 'listening', 'spelling', 'usage'].map(d => [d, { successes: 1, failures: 0, partials: 0 }])),
    reviewCount: 1,
    wrong: { active: false, successesSinceFailure: 0, modes: {} },
    leech: undefined as VocabularyLeechState | undefined,
  }));
  return {
    vocabulary,
    vocabularyStates,
    vocabularyReviews: [],
    vocabularyEvidence: [],
    vocabularySessions: [],
    vocabularyActivities: [],
    wordbookProgress: [],
    wordbookEnrollments: [],
    settings: { vocabulary: { autoPlay: false, layout: 'cards' } as Record<string, unknown> },
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  localStorage.clear();
  sessionStorage.clear();
  owner.current = 'account-one';
  player.play.mockReset().mockResolvedValue({ ok: true, source: 'speech', accent: 'uk', voice: 'Test UK voice' });
  player.stop.mockReset();
  const state = makeState();
  fb.current = {
    state,
    stateRef: { current: state },
    toast: vi.fn(),
    loadVocabularyCatalog: vi.fn(async () => true),
    persistNow: vi.fn(async () => true),
    saveVocabularyPreferences: vi.fn(async () => true),
    persistVocabularySession: vi.fn(async (nextState: ReturnType<typeof makeState>) => {
      fb.current.state = nextState;
      fb.current.stateRef.current = nextState;
      return true;
    }),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('early=1 loads soonest-due learned cards even when nothing is currently due and labels Early review', async () => {
  const teaching = vi.spyOn(releasedVocabulary, 'loadReleasedVocabularyTeaching').mockResolvedValue({ books: [], units: [], entries: [], memberships: [] });
  try {
    render(
      <MemoryRouter initialEntries={['/vocabulary/review?mode=definition&early=1']}>
        <Routes>
          <Route path="/vocabulary/review" element={<VocabularyPracticePage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Early review/i)).toBeInTheDocument();
    const start = await screen.findByRole('button', { name: 'Start session' });
    expect(start).toBeEnabled();
    await userEvent.click(start);
    // Soonest-due card (entry-1 due 2099-01-01) comes before entry-0 (due 2099-01-02)
    expect(await screen.findByText('Logical and consistent.')).toBeInTheDocument();
  } finally {
    teaching.mockRestore();
  }
});

test('controller captures bounded per-card durationMs on answer submission', async () => {
  const nowSpy = vi.spyOn(Date, 'now');
  let clock = Date.parse('2026-10-20T10:00:00Z');
  nowSpy.mockImplementation(() => clock);

  fb.current.state.vocabularyStates[0].cards.definition.due = new Date('2020-01-01T00:00:00Z');
  fb.current.state.vocabularyStates[1].cards.definition.due = new Date('2020-01-01T00:00:00Z');
  const teaching = vi.spyOn(releasedVocabulary, 'loadReleasedVocabularyTeaching').mockResolvedValue({ books: [], units: [], entries: [], memberships: [] });
  try {
    render(
      <MemoryRouter initialEntries={['/vocabulary/review?mode=definition&dueOnly=true']}>
        <Routes>
          <Route path="/vocabulary/review" element={<VocabularyPracticePage />} />
        </Routes>
      </MemoryRouter>,
    );
    const start = await screen.findByRole('button', { name: 'Start session' });
    await waitFor(() => expect(start).toBeEnabled());
    await userEvent.click(start);

    // Simulate 2.4s response time on card 1
    clock += 2400;
    const input1 = screen.getByRole('textbox', { name: 'Answer 1' });
    fireEvent.change(input1, { target: { value: 'affect' } });
    await userEvent.click(screen.getByRole('button', { name: 'Next card' }));

    clock += 8000;
    const input2 = screen.getByRole('textbox', { name: 'Answer 2' });
    fireEvent.change(input2, { target: { value: 'coherent' } });
    await userEvent.click(screen.getByRole('button', { name: 'Submit session' }));

    await waitFor(() => expect(fb.current.persistVocabularySession).toHaveBeenCalled());
    const submitted = fb.current.persistVocabularySession.mock.calls[0][0];
    expect(submitted.vocabularyReviews[0].durationMs).toBeGreaterThanOrEqual(2000);
    expect(submitted.vocabularyReviews[0].durationMs).toBeLessThanOrEqual(120_000);
  } finally {
    teaching.mockRestore();
  }
});

test('leech card hides confusion notes and remediation link before submission until Show hint is clicked, and marks usedHint', async () => {
  const nowSpy = vi.spyOn(Date, 'now');
  let clock = Date.parse('2026-10-20T10:00:00Z');
  nowSpy.mockImplementation(() => clock);

  fb.current.state.vocabularyStates[0].cards.definition.due = new Date('2020-01-01T00:00:00Z');
  fb.current.state.vocabularyStates[0].leech = { active: true, lapses: 5, detectedAt: '2026-10-10T00:00:00Z' };
  const teaching = vi.spyOn(releasedVocabulary, 'loadReleasedVocabularyTeaching').mockResolvedValue({ books: [], units: [], entries: [], memberships: [] });
  try {
    render(
      <MemoryRouter initialEntries={['/vocabulary/review?mode=definition&dueOnly=true']}>
        <Routes>
          <Route path="/vocabulary/review" element={<VocabularyPracticePage />} />
        </Routes>
      </MemoryRouter>,
    );
    const start = await screen.findByRole('button', { name: 'Start session' });
    await waitFor(() => expect(start).toBeEnabled());
    await act(async () => {
      fireEvent.click(start);
    });
    expect(await screen.findByText(/Leech · Confusion check/i)).toBeInTheDocument();
    expect(screen.queryByText('Affect is usually a verb; effect is usually a noun.')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Practice (cloze|distinction)/ })).not.toBeInTheDocument();

    const showHint = screen.getByRole('button', { name: 'Show hint' });
    await userEvent.click(showHint);
    expect(screen.getByText('Affect is usually a verb; effect is usually a noun.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Practice cloze' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show hint' })).not.toBeInTheDocument();

    clock += 1500;
    fireEvent.change(screen.getByRole('textbox', { name: 'Answer 1' }), { target: { value: 'affect' } });
    await userEvent.click(screen.getByRole('button', { name: 'Submit session' }));
    await waitFor(() => expect(fb.current.persistVocabularySession).toHaveBeenCalledTimes(1));
    const submittedState = fb.current.persistVocabularySession.mock.calls[0][0];
    // Because usedHint was set, a fast answer on card 0 must NOT earn Rating.Easy (4 days)
    expect(submittedState.vocabularyStates[0].cards.definition.scheduled_days).toBeLessThan(3);
  } finally {
    teaching.mockRestore();
  }
});

test('leech card in immediate feedback reveals confusion notes after check without setting usedHint', async () => {
  const nowSpy = vi.spyOn(Date, 'now');
  let clock = Date.parse('2026-10-20T10:00:00Z');
  nowSpy.mockImplementation(() => clock);

  fb.current.state.settings.vocabulary = { autoPlay: false, layout: 'cards', feedback: 'immediate' };
  fb.current.state.vocabularyStates[0].cards.definition.due = new Date('2020-01-01T00:00:00Z');
  fb.current.state.vocabularyStates[0].leech = { active: true, lapses: 5, detectedAt: '2026-10-10T00:00:00Z' };
  fb.current.state.vocabularyStates[1].cards.definition.due = new Date('2099-01-01T00:00:00Z');
  const teaching = vi.spyOn(releasedVocabulary, 'loadReleasedVocabularyTeaching').mockResolvedValue({ books: [], units: [], entries: [], memberships: [] });
  try {
    render(
      <MemoryRouter initialEntries={['/vocabulary/review?mode=definition&dueOnly=true']}>
        <Routes>
          <Route path="/vocabulary/review" element={<VocabularyPracticePage />} />
        </Routes>
      </MemoryRouter>,
    );
    const start = await screen.findByRole('button', { name: 'Start session' });
    await waitFor(() => expect(start).toBeEnabled());
    await userEvent.click(start);

    expect(await screen.findByText(/Leech · Confusion check/i)).toBeInTheDocument();
    expect(screen.queryByText('Affect is usually a verb; effect is usually a noun.')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Practice cloze' })).not.toBeInTheDocument();

    clock += 1500;
    const input = screen.getByRole('textbox', { name: 'Answer 1' });
    fireEvent.change(input, { target: { value: 'affect' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(await screen.findByText('Correct')).toBeInTheDocument();
    expect(screen.getByText('Affect is usually a verb; effect is usually a noun.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Practice cloze' })).toBeInTheDocument();

    // 2nd Enter submits the 1-card session; without usedHint, fast answer earns Rating.Easy
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(fb.current.persistVocabularySession).toHaveBeenCalledTimes(1));
    const submittedState = fb.current.persistVocabularySession.mock.calls[0][0];
    expect(submittedState.vocabularyStates[0].cards.definition.scheduled_days).toBeGreaterThanOrEqual(3);
  } finally {
    teaching.mockRestore();
  }
});
