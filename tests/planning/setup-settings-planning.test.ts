import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement as h, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { emptyState } from '../../src/domain/state';
import { VOCABULARY_CATALOG } from '../../src/domain/vocabulary/catalog';
import { PlanningSettings } from '../../src/features/settings/PlanningSettings';
import { settingsDraft, type SettingsDraft } from '../../src/features/settings/settingsDraft';
import { TaskEditor } from '../../src/features/planning/TaskEditor';

type PlanningTestState = Omit<ReturnType<typeof emptyState>, 'wordbookEnrollments'> & {
  wordbookEnrollments: { bookId: string; id: string }[];
};

const mocks = vi.hoisted(() => ({
  fb: null as unknown as {
    state: PlanningTestState;
    stateRef: { current: PlanningTestState };
    ensureQuestionBank: ReturnType<typeof vi.fn>;
    loadVocabularyCatalog: ReturnType<typeof vi.fn>;
    changePlan: ReturnType<typeof vi.fn>;
  },
  owner: 'account-1',
}));

vi.mock('../../src/context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../src/storage/remote', () => ({ accountId: () => mocks.owner }));
vi.mock('../../src/storage/examCatalog', () => ({
  loadExamCatalog: vi.fn(async () => ({ papers: [], sections: [] })),
  loadExamSections: vi.fn(async () => ({ sections: [] })),
}));

beforeEach(() => {
  mocks.owner = 'account-1';
  const state = {
    ...emptyState(),
    questions: [{ id: 'q1', type: '2', name: 'Essay One', prompt: 'Discuss.', incomplete: false }],
    speakingTopics: [],
    wordbookEnrollments: [{ bookId: 'b1', id: 'enr-1' }],
    plans: [],
  };
  mocks.fb = {
    state,
    stateRef: { current: state },
    ensureQuestionBank: vi.fn(async () => state.questions),
    loadVocabularyCatalog: vi.fn(async () => {}),
    changePlan: vi.fn(async () => true),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function PlanningSettingsHarness({ initial }: { initial: SettingsDraft }) {
  const [draft, setDraft] = useState(initial);
  const update = (patch: Partial<SettingsDraft>) => setDraft((current) => ({ ...current, ...patch }));
  return h(
    MemoryRouter,
    null,
    h(PlanningSettings, { draft, update, section: 'vocabulary' }),
    h(PlanningSettings, { draft, update, section: 'schedule' }),
  );
}

describe('PlanningSettings numeric editing and WeeklyTemplate reset', () => {
  test('clearing numeric inputs does not snap back to sticky zero during editing', () => {
    const initial = settingsDraft(emptyState().settings);
    render(h(PlanningSettingsHarness, { initial }));
    const dailyWords = screen.getByRole('spinbutton', { name: 'Daily new words' }) as HTMLInputElement;
    fireEvent.change(dailyWords, { target: { value: '' } });
    expect(dailyWords.value).toBe('');
    fireEvent.change(dailyWords, { target: { value: '15' } });
    expect(dailyWords).toHaveValue(15);
  });

  test('WeeklyTemplate open state resyncs when account or draft resets', () => {
    const customized = settingsDraft({
      ...emptyState().settings,
      planning: { ...emptyState().settings.planning, week: { 1: { minutes: 45 } } },
    });
    const view = render(
      h(MemoryRouter, null, h(PlanningSettings, { draft: customized, update: vi.fn(), section: 'schedule' })),
    );
    expect(screen.getByText('Customise individual days').closest('details')).toHaveAttribute('open');

    mocks.owner = 'account-2';
    const fresh = settingsDraft(emptyState().settings);
    view.rerender(
      h(MemoryRouter, null, h(PlanningSettings, { draft: fresh, update: vi.fn(), section: 'schedule' })),
    );
    expect(screen.getByText('Customise individual days').closest('details')).not.toHaveAttribute('open');
  });
});

describe('TaskEditor preview and batch bounds', () => {
  test('changing due date updates preview task dateKey and rejects out-of-range or fractional batch numbers', async () => {
    const unit = {
      id: 'u1',
      bookId: 'b1',
      title: 'Unit 1',
      kind: 'group',
      order: 1,
      entryIds: Array.from({ length: 20 }, (_, i) => `e-${i}`),
    };
    const book = { id: 'b1', title: 'Book 1' };
    VOCABULARY_CATALOG.books.push(book as unknown as (typeof VOCABULARY_CATALOG.books)[number]);
    VOCABULARY_CATALOG.units.push(unit as unknown as (typeof VOCABULARY_CATALOG.units)[number]);
    try {
      const user = userEvent.setup();
      render(h(TaskEditor, { mode: 'add', plan: null, dateKey: '2026-10-14', onClose: vi.fn() }));
      const dateInput = screen.getByLabelText('Study date');
      fireEvent.change(dateInput, { target: { value: '2026-10-20' } });
      await user.click(screen.getByRole('button', { name: 'Add task' }));
      expect(mocks.fb.changePlan).toHaveBeenCalledWith(null, expect.objectContaining({ dateKey: '2026-10-20' }), expect.any(Object));

      mocks.fb.changePlan.mockClear();
      await user.click(screen.getByRole('combobox', { name: 'Skill' }));
      await user.click(screen.getByRole('option', { name: 'Vocabulary' }));
      expect(await screen.findByText(/1 matching/)).toBeInTheDocument();
      const materialSearch = screen.getByRole('searchbox', { name: 'Search material' });
      fireEvent.change(materialSearch, { target: { value: 'zzzzz' } });
      expect(screen.getByText(/0 matching/)).toBeInTheDocument();
      fireEvent.change(materialSearch, { target: { value: '' } });
      const materialSelect = await screen.findByRole('combobox', { name: 'Material' });
      await user.click(materialSelect);
      await user.click(screen.getByRole('option', { name: /Unit 1/ }));
      const batchInput = await screen.findByRole('spinbutton', { name: 'Batch number' });
      fireEvent.change(batchInput, { target: { value: '5' } });
      expect(screen.getByRole('button', { name: 'Add task' })).toBeDisabled();
      fireEvent.change(batchInput, { target: { value: '1.5' } });
      expect(screen.getByRole('button', { name: 'Add task' })).toBeDisabled();
      fireEvent.change(batchInput, { target: { value: '2' } });
      expect(screen.getByRole('button', { name: 'Add task' })).toBeEnabled();
    } finally {
      VOCABULARY_CATALOG.books.splice(VOCABULARY_CATALOG.books.indexOf(book as unknown as (typeof VOCABULARY_CATALOG.books)[number]), 1);
      VOCABULARY_CATALOG.units.splice(VOCABULARY_CATALOG.units.indexOf(unit as unknown as (typeof VOCABULARY_CATALOG.units)[number]), 1);
    }
  });

  test('renders Choose a wordbook link safely inside and outside router when no vocabulary wordbooks are enrolled', async () => {
    mocks.fb.state.wordbookEnrollments = [];
    const user = userEvent.setup();

    const outside = render(h(TaskEditor, { mode: 'add', plan: null, dateKey: '2026-10-14', onClose: vi.fn() }));
    await user.click(screen.getByRole('combobox', { name: 'Skill' }));
    await user.click(screen.getByRole('option', { name: 'Vocabulary' }));
    const outsideLink = await screen.findByRole('link', { name: 'Choose a wordbook' });
    expect(outsideLink).toHaveAttribute('href', '/vocabulary/wordbooks');
    outside.unmount();

    render(h(MemoryRouter, null, h(TaskEditor, { mode: 'add', plan: null, dateKey: '2026-10-14', onClose: vi.fn() })));
    await user.click(screen.getByRole('combobox', { name: 'Skill' }));
    await user.click(screen.getByRole('option', { name: 'Vocabulary' }));
    const insideLink = await screen.findByRole('link', { name: 'Choose a wordbook' });
    expect(insideLink).toHaveAttribute('href', '/vocabulary/wordbooks');
  });
});
