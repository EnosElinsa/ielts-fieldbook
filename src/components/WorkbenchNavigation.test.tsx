import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import * as formatModule from '../lib/format';
import { VOCABULARY_CATALOG } from '../domain/vocabulary/catalog';
import { signOut } from '../auth/AuthGate';
import { AccountMenu, CommandSearch, MobileNavigation } from './WorkbenchNavigation';
import { canonicalListeningUrl, moduleFor, studyLinkActive } from './workspaceNavigation';
const { fb, preloadRoute, loadExamCatalog } = vi.hoisted(() => ({
  preloadRoute: vi.fn(),
  loadExamCatalog: vi.fn(),
  fb: {
    state: {
      questions: [] as Array<{ id: string; name: string }>,
      speakingTopics: [],
      sessions: [] as Array<{ id: string; name: string }>,
      vocabulary: [] as Array<{ id: string; term: string; meaning: string; senses: Array<{ id: string; definition: string; synonyms?: string[] }> }>,
      examAttempts: [],
      stories: [] as Array<{ id: string; title: string; event: string }>,
    },
    setSkill: vi.fn(),
    moduleStatus: undefined as Record<string, string> | undefined,
    ensureAccountModule: vi.fn(),
    ensureQuestionBank: vi.fn(),
  },
}));
vi.mock('../context/FieldbookContext', () => ({ useFieldbook: () => fb }));
vi.mock('../context/ThemeContext', () => ({ useTheme: () => ({ theme: 'light', setTheme: vi.fn() }) }));
vi.mock('../auth/AuthGate', () => ({ signOut: vi.fn(async () => {}) }));
vi.mock('../routePreload', () => ({ preloadRoute }));
vi.mock('../storage/examCatalog', () => ({ loadExamCatalog: (...args: unknown[]) => loadExamCatalog(...args) }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks(); fb.moduleStatus = undefined; fb.state.stories = []; loadExamCatalog.mockReset(); });
test('search routes reading and listening through skill selection', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><CommandSearch open onClose={() => {}} /></MemoryRouter>);
  await user.type(screen.getByRole('combobox', { name: 'Search Fieldbook' }), 'Reading');
  await user.click(screen.getByRole('option', { name: 'Reading Page' }));
  expect(fb.setSkill).toHaveBeenCalledWith('reading', '/reading');
});

test.each([{ isComposing: true }, { keyCode: 229 }])('search leaves IME confirmation and candidate selection to the input method (%j)', async composition => {
  const close = vi.fn();
  render(<MemoryRouter><CommandSearch open onClose={close} /></MemoryRouter>);
  const input = screen.getByRole('combobox', { name: 'Search Fieldbook' });
  await userEvent.type(input, 'Reading');
  const active = input.getAttribute('aria-activedescendant');
  fireEvent.keyDown(input, { key: 'ArrowDown', ...composition });
  expect(input).toHaveAttribute('aria-activedescendant', active);
  fireEvent.keyDown(input, { key: 'Enter', ...composition });
  expect(close).not.toHaveBeenCalled();
  expect(fb.setSkill).not.toHaveBeenCalled();
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(close).toHaveBeenCalledOnce();
  expect(fb.setSkill).toHaveBeenCalledWith('reading', '/reading');
});

test('search keeps a valid active result when loaded results shrink without a query change', async () => {
  const questions = fb.state.questions;
  fb.state.questions = Array.from({ length: 3 }, (_, index) => ({ id: String(index), name: `Reading question ${index}` }));
  try {
    const close = vi.fn();
    const view = render(<MemoryRouter><CommandSearch open onClose={close} /></MemoryRouter>);
    const input = screen.getByRole('combobox', { name: 'Search Fieldbook' });
    await userEvent.type(input, 'Reading');
    for (let index = 0; index < 4; index++) fireEvent.keyDown(input, { key: 'ArrowDown' });
    fb.state = { ...fb.state, questions: [] };
    view.rerender(<MemoryRouter><CommandSearch open onClose={close} /></MemoryRouter>);
    const selected = screen.getByRole('option', { selected: true });
    expect(input).toHaveAttribute('aria-activedescendant', selected.id);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(close).toHaveBeenCalledOnce();
    expect(fb.setSkill).toHaveBeenCalledWith('reading', '/reading/review');
  } finally { fb.state = { ...fb.state, questions }; }
});
test.each(['Listening', 'Reading', 'Writing', 'Speaking'])('mobile Practice offers %s equally and closes before navigating', async label => {
  const select = vi.fn(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  render(<MemoryRouter><MobileNavigation onMore={() => {}} onSelectModule={select} /></MemoryRouter>);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Practice' }));
  const menu = screen.getByRole('menu', { name: 'Practice' });
  expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Listening', 'Reading', 'Writing', 'Speaking']);
  await user.click(within(menu).getByRole('menuitem', { name: label }));
  expect(select).toHaveBeenCalledWith(label.toLowerCase());
});


test.each(['reading', 'listening'])('command search opens the %s review page in its module', async (skill) => {
  render(<MemoryRouter><CommandSearch open onClose={() => {}} /></MemoryRouter>);
  const user = userEvent.setup();
  await user.type(screen.getByRole('combobox', { name: 'Search Fieldbook' }), `${skill} review`);
  await user.click(screen.getByRole('option'));
  expect(fb.setSkill).toHaveBeenCalledWith(skill, `/${skill}/review`);
});

test('search remains open and dismissible while data is loading, and failed results offer retry', async () => {
  fb.moduleStatus = { productive: 'loading', vocabulary: 'loading', receptive: 'loading' };
  fb.ensureAccountModule.mockRejectedValue(new Error('Connection unavailable'));
  fb.ensureQuestionBank.mockResolvedValue([]);
  const close = vi.fn();
  render(<MemoryRouter><CommandSearch open onClose={close} /></MemoryRouter>);
  expect(screen.getByRole('dialog', { name: 'Search Fieldbook' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Search Fieldbook' })).toBeInTheDocument();
  expect(fb.ensureAccountModule).not.toHaveBeenCalled();
  expect(fb.ensureQuestionBank).not.toHaveBeenCalled();
  await userEvent.type(screen.getByRole('combobox', {name:'Search Fieldbook'}), 'reading');
  expect(await screen.findByRole('alert')).toHaveTextContent('Connection unavailable');
  await userEvent.click(screen.getByRole('button', { name: 'Retry search' }));
  expect(fb.ensureAccountModule).toHaveBeenCalledTimes(6);
  await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
  expect(close).toHaveBeenCalledOnce();
});

test('mobile navigation promotes planning and shows the active skill in Practice', () => {
  render(<MemoryRouter initialEntries={['/review?skill=speaking']}><MobileNavigation onMore={() => {}} /></MemoryRouter>);
  const nav = screen.getByRole('navigation', { name: 'Main navigation' });
  expect(Array.from(nav.children).map(item => item.getAttribute('aria-label') || item.textContent)).toEqual(['Today', 'Planning', 'Practice: Speaking', 'Vocabulary', 'More']);
  expect(within(nav).getByRole('button', { name: 'Practice: Speaking' })).toHaveAttribute('aria-current', 'page');
});

test('listening questions remains active across bank, standard practice, mock, and intensive paths', () => {
  for (const [path, search, expected] of [['/listening', '?mode=intensive', '/listening'], ['/listening/intensive/part1', '', '/listening'], ['/listening/intensive/part1', '?sentence=s1&review=sentence', '/listening/review'], ['/listening/part1', '', '/listening'], ['/listening/mock/paper1', '', '/listening'], ['/listening/review/a1', '', '/listening/review'], ['/listening/review', '', '/listening/review'], ['/listening', '', '/listening']]) {
    const active = ['/listening', '/listening/review'].filter(to => studyLinkActive(to, path, search, 'listening'));
    expect(active).toEqual([expected]);
  }
});

test.each(['/listening/part1', '/listening/intensive/part1', '/listening/mock/paper1', '/listening/review/a1'])('mobile listening remains active on %s', path => {
  render(<MemoryRouter initialEntries={[path]}><MobileNavigation onMore={() => {}} /></MemoryRouter>);
  expect(screen.getByRole('button', { name: 'Practice: Listening' })).toHaveAttribute('aria-current', 'page');
});

test.each(['/settings', '/settings/audio'])('settings remains available under mobile More on %s', path => {
  render(<MemoryRouter initialEntries={[path]}><MobileNavigation onMore={() => {}} /></MemoryRouter>);
  expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page');
  expect(screen.queryByRole('button', { name: 'Planning' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument();
});

test('planning has a direct guarded link with its own current state', async () => {
  const select = vi.fn();
  render(<MemoryRouter initialEntries={['/planning']}><MobileNavigation onMore={() => {}} onSelectModule={select}/></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'Planning' })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('button', { name: 'More' })).not.toHaveAttribute('aria-current');
  await userEvent.click(screen.getByRole('link', { name: 'Planning' }));
  expect(select).toHaveBeenCalledWith('planning');
});

test('legacy listening bank canonicalization keeps filters, paging and hash', () => {
  expect(canonicalListeningUrl('/listening?mode=intensive&book=8&q=city+garden&page=3#results')).toBe('/listening?book=8&q=city+garden&page=3#results');
  expect(moduleFor('/today', '', 'writing')).toBe('today');
  expect(moduleFor('/planning', '', 'writing')).toBe('planning');
  expect(moduleFor('/settings/audio', '', 'writing')).toBe('settings');
});


test('mobile Practice supports keyboard dismissal and guarded skill selection', async () => {
  render(<MemoryRouter><MobileNavigation onMore={() => {}} /></MemoryRouter>);
  const user = userEvent.setup();
  const trigger = screen.getByRole('button', {name:'Practice'});
  await user.click(trigger);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  await user.click(screen.getByRole('menuitem', {name:'Speaking'}));
  expect(fb.setSkill).toHaveBeenCalledWith('speaking', '/speak');
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
});

test('selecting the active Practice skill with the keyboard returns focus to its trigger', async () => {
  render(<MemoryRouter initialEntries={['/listening']}><MobileNavigation onMore={() => {}} /></MemoryRouter>);
  const user = userEvent.setup();
  const trigger = screen.getByRole('button', {name:'Practice: Listening'});
  trigger.focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(screen.getByRole('menuitem', {name:'Listening'})).toHaveFocus());
  await user.keyboard('{Enter}');
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  expect(fb.setSkill).not.toHaveBeenCalled();
  await waitFor(() => expect(trigger).toHaveFocus());
});

test('a blocked Practice navigation retains trigger focus while waiting for a decision', async () => {
  const block = (event: Event) => event.preventDefault();
  document.addEventListener('fieldbook:before-navigate', block);
  try {
    render(<MemoryRouter><MobileNavigation onMore={() => {}} /></MemoryRouter>);
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', {name:'Practice'});
    trigger.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('menuitem', {name:'Listening'})).toHaveFocus());
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(fb.setSkill).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger).toHaveFocus());
  } finally { document.removeEventListener('fieldbook:before-navigate', block); }
});

test('CommandSearch collapses aria-expanded on zero matches and indexes Stories, Account, and formatted question names', async () => {
  const originalQuestions = fb.state.questions;
  fb.state.questions = [{ id: 'q-chart', name: '折线图 Transport' }];
  try {
    const user = userEvent.setup();
    render(<MemoryRouter><CommandSearch open onClose={() => {}} /></MemoryRouter>);
    const input = screen.getByRole('combobox', { name: 'Search Fieldbook' });
    await user.type(input, 'Stories');
    expect(screen.getByRole('option', { name: /Stories Page/ })).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'Account');
    expect(screen.getByRole('option', { name: /Account Page/ })).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'Line graph');
    expect(screen.getByRole('option', { name: /Line graph Transport/ })).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'zzzznothing');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(input).not.toHaveAttribute('aria-activedescendant');
    expect(input).not.toHaveAttribute('aria-controls');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByText('No matching results.', { selector: '.empty' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('No matching results.');
  } finally {
    fb.state.questions = originalQuestions;
  }
});

test('CommandSearch announces polite sr-only result counts and marks decorative icons aria-hidden', async () => {
  const user = userEvent.setup();
  const view = render(<MemoryRouter><CommandSearch open onClose={() => {}} /></MemoryRouter>);
  const input = screen.getByRole('combobox', { name: 'Search Fieldbook' });
  expect(input).toHaveAttribute('aria-controls', 'command-results');
  const listbox = screen.getByRole('listbox', { name: 'Search results' });
  expect(listbox.querySelector('.empty')).toBeNull();
  const status = screen.getByRole('status');
  expect(status).toHaveClass('sr-only');
  expect(status).toHaveAttribute('aria-live', 'polite');
  expect(status).toHaveAttribute('aria-atomic', 'true');
  expect(status).toHaveTextContent(/\d+ results?/);

  await user.type(input, 'Vocabulary words');
  expect(status).toHaveTextContent('1 result');
  for (const svg of Array.from(view.baseElement.querySelectorAll('.command-modal svg'))) {
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  }
});

test('CommandSearch separates index construction from query filtering across rapid keystrokes', () => {
  const originalQuestions = fb.state.questions;
  fb.state.questions = Array.from({ length: 25 }, (_, i) => ({ id: `q-${i}`, name: `Question topic ${i}` }));
  const displaySpy = vi.spyOn(formatModule, 'displayName');
  try {
    render(<MemoryRouter><CommandSearch open onClose={() => {}} /></MemoryRouter>);
    const input = screen.getByRole('combobox', { name: 'Search Fieldbook' });
    displaySpy.mockClear();
    for (const q of ['q', 'qu', 'que', 'ques', 'quest']) {
      fireEvent.change(input, { target: { value: q } });
    }
    // Building the index once runs displayName at most 25 times, not 5 * 25 = 125 times.
    expect(displaySpy.mock.calls.length).toBeLessThanOrEqual(25);
  } finally {
    fb.state.questions = originalQuestions;
  }
});

test('CommandSearch debounces cloud module hydration by 200ms and skips hydration when cleared before timeout', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fb.moduleStatus = { productive: 'unloaded', vocabulary: 'unloaded', receptive: 'unloaded' };
  fb.ensureAccountModule.mockResolvedValue(undefined);
  fb.ensureQuestionBank.mockResolvedValue([]);

  render(<MemoryRouter><CommandSearch open onClose={() => {}} /></MemoryRouter>);
  const input = screen.getByRole('combobox', { name: 'Search Fieldbook' });

  // Character 0 & rapid type + clear before 200ms must not trigger hydration.
  expect(fb.ensureAccountModule).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'r' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(fb.ensureAccountModule).not.toHaveBeenCalled();

  fireEvent.change(input, { target: { value: '' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  expect(fb.ensureAccountModule).not.toHaveBeenCalled();

  // Sustained query hydrates once the 200ms debounce elapses.
  fireEvent.change(input, { target: { value: 'reading' } });
  await act(async () => { await vi.advanceTimersByTimeAsync(150); });
  expect(fb.ensureAccountModule).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(60); });
  expect(fb.ensureAccountModule).toHaveBeenCalled();
});

test('MobileNavigation preloads routes on hover and focus', () => {
  render(<MemoryRouter initialEntries={['/today']}><MobileNavigation onMore={() => {}} /></MemoryRouter>);
  const nav = screen.getByRole('navigation', { name: 'Main navigation' });
  fireEvent.mouseEnter(within(nav).getByRole('link', { name: 'Today' }));
  fireEvent.focus(within(nav).getByRole('link', { name: 'Planning' }));
  fireEvent.mouseEnter(within(nav).getByRole('link', { name: 'Vocabulary' }));

  expect(preloadRoute).toHaveBeenCalledWith('/');
  expect(preloadRoute).toHaveBeenCalledWith('/planning');
  expect(preloadRoute).toHaveBeenCalledWith('/vocabulary');
});

test('CommandSearch indexes vocab definitions/synonyms, Cambridge passages, wordbook groups, and stories with error isolation and 12-match cap', async () => {
  const originalVocab = fb.state.vocabulary;
  const originalBooks = [...VOCABULARY_CATALOG.books];
  const originalUnits = [...VOCABULARY_CATALOG.units];
  fb.state.vocabulary = [
    {
      id: 'v-resilient',
      term: 'resilient',
      meaning: 'Able to withstand shock',
      senses: [{ id: 's1', definition: 'Recovering quickly from setback', synonyms: ['hardy', 'adaptable'] }],
    },
  ];
  fb.state.stories = [{ id: 'st-1', title: 'Midnight Ferry Crossing', event: 'Missed the boat' }];
  VOCABULARY_CATALOG.books.splice(0, VOCABULARY_CATALOG.books.length, { id: 'book-core', title: 'Core Academic Book' } as unknown as (typeof VOCABULARY_CATALOG.books)[number]);
  VOCABULARY_CATALOG.units.splice(0, VOCABULARY_CATALOG.units.length, { id: 'unit-env', bookId: 'book-core', title: 'Environment Unit', kind: 'group' } as unknown as (typeof VOCABULARY_CATALOG.units)[number]);

  loadExamCatalog.mockImplementation(async (skill: string) => {
    if (skill === 'reading') {
      return {
        papers: [{ id: 'p-1', book: 18, test: 1 }],
        sections: [{ id: 'sec-wetlands', paperId: 'p-1', skill: 'reading', part: 1, title: 'City Wetlands Passage' }],
        passages: [{ id: 'pas-1', sectionId: 'sec-wetlands', title: 'Restoring City Wetlands' }],
      };
    }
    throw new Error('Listening catalog offline');
  });

  try {
    const user = userEvent.setup();
    render(<MemoryRouter><CommandSearch open onClose={() => {}} /></MemoryRouter>);
    const input = screen.getByRole('combobox', { name: 'Search Fieldbook' });

    // Vocabulary synonym match
    await user.type(input, 'adaptable');
    expect(screen.getByRole('option', { name: /resilient/i })).toBeInTheDocument();

    // Cambridge passage match (even when listening catalog fails!)
    await user.clear(input);
    await user.type(input, 'Wetlands');
    expect(await screen.findByRole('option', { name: /Wetlands/i })).toBeInTheDocument();

    // Wordbook book & unit match
    await user.clear(input);
    await user.type(input, 'Environment Unit');
    expect(screen.getByRole('option', { name: /Environment Unit/i })).toBeInTheDocument();

    // Speaking story match
    await user.clear(input);
    await user.type(input, 'Midnight Ferry');
    expect(screen.getByRole('option', { name: /Midnight Ferry Crossing/i })).toBeInTheDocument();

    // 12-match cap respected
    fb.state.vocabulary = Array.from({ length: 20 }, (_, i) => ({
      id: `cap-${i}`,
      term: `alpha${i}`,
      meaning: 'Common shared definition',
      senses: [{ id: `s-${i}`, definition: 'Common shared definition' }],
    }));
    await user.clear(input);
    await user.type(input, 'alpha');
    expect(screen.getAllByRole('option').length).toBeLessThanOrEqual(12);
  } finally {
    fb.state.vocabulary = originalVocab;
    VOCABULARY_CATALOG.books.splice(0, VOCABULARY_CATALOG.books.length, ...originalBooks);
    VOCABULARY_CATALOG.units.splice(0, VOCABULARY_CATALOG.units.length, ...originalUnits);
  }
});

test('CommandSearch handles 5,000 vocabulary + 200 stories + 500 sessions within budget and caps at 12 options', () => {
  const originalVocab = fb.state.vocabulary;
  const originalStories = fb.state.stories;
  const originalSessions = fb.state.sessions;
  fb.state.vocabulary = Array.from({ length: 5000 }, (_, i) => ({
    id: `stress-v-${i}`,
    term: `stressword${i}`,
    meaning: `Definition ${i}`,
    senses: [{ id: `s-${i}`, definition: `Definition ${i}`, synonyms: [`synonym${i}`] }],
  }));
  fb.state.stories = Array.from({ length: 200 }, (_, i) => ({
    id: `stress-st-${i}`,
    title: `Stress Story ${i}`,
    event: `Event ${i}`,
  }));
  fb.state.sessions = Array.from({ length: 500 }, (_, i) => ({
    id: `stress-sess-${i}`,
    name: `Stress Session ${i}`,
  }));
  try {
    const t0 = performance.now();
    render(<MemoryRouter><CommandSearch open onClose={() => {}} /></MemoryRouter>);
    const input = screen.getByRole('combobox', { name: 'Search Fieldbook' });
    fireEvent.change(input, { target: { value: 'stressword499' } });
    const elapsed = performance.now() - t0;
    const options = screen.getAllByRole('option');
    expect(options.length).toBeLessThanOrEqual(12);
    expect(options.some(opt => /stressword499/i.test(opt.textContent || ''))).toBe(true);
    expect(elapsed).toBeLessThan(1500);
  } finally {
    fb.state.vocabulary = originalVocab;
    fb.state.stories = originalStories;
    fb.state.sessions = originalSessions;
  }
});

test('CommandSearch routes chapter units to #chapter-<id>, supports tokenized search, and opens stories with ?story=<id>', async () => {
  const originalBooks = [...VOCABULARY_CATALOG.books];
  const originalUnits = [...VOCABULARY_CATALOG.units];
  const originalStories = fb.state.stories;
  VOCABULARY_CATALOG.books.splice(0, VOCABULARY_CATALOG.books.length, { id: 'book-a', title: 'Academic Core' } as unknown as (typeof VOCABULARY_CATALOG.books)[number]);
  VOCABULARY_CATALOG.units.splice(
    0,
    VOCABULARY_CATALOG.units.length,
    { id: 'chap/1', bookId: 'book-a', title: 'Chapter One Foundations', kind: 'chapter' } as unknown as (typeof VOCABULARY_CATALOG.units)[number],
    { id: 'grp-1', bookId: 'book-a', parentId: 'chap/1', title: 'Climate Group', kind: 'group' } as unknown as (typeof VOCABULARY_CATALOG.units)[number],
  );
  fb.state.stories = [{ id: 'story-42', title: 'Midnight Ferry Crossing', event: 'Missed boat at harbour' }];

  function LocationReadout() {
    const loc = useLocation();
    return <output aria-label="Search destination">{loc.pathname + loc.search + loc.hash}</output>;
  }

  try {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <MemoryRouter initialEntries={['/today']}>
        <CommandSearch open onClose={onClose} />
        <Routes>
          <Route path="*" element={<LocationReadout />} />
        </Routes>
      </MemoryRouter>,
    );
    const input = screen.getByRole('combobox', { name: 'Search Fieldbook' });

    // Tokenized query matches non-adjacent words.
    await user.type(input, 'Chapter Foundations');
    const chapterOption = screen.getByRole('option', { name: /Chapter One Foundations.*Wordbook chapter/ });
    await user.click(chapterOption);
    expect(screen.getByLabelText('Search destination')).toHaveTextContent('/vocabulary/wordbooks/book-a#chapter-chap%2F1');

    // Tokenized story search navigates to /stories?story=<id>.
    await user.clear(input);
    await user.type(input, 'Midnight Crossing');
    const storyOption = screen.getByRole('option', { name: /Midnight Ferry Crossing/ });
    await user.click(storyOption);
    expect(fb.setSkill).toHaveBeenCalledWith('speaking', '/stories?story=story-42');
  } finally {
    VOCABULARY_CATALOG.books.splice(0, VOCABULARY_CATALOG.books.length, ...originalBooks);
    VOCABULARY_CATALOG.units.splice(0, VOCABULARY_CATALOG.units.length, ...originalUnits);
    fb.state.stories = originalStories;
  }
});

test('AccountMenu Sign out is routed through practice navigation guard before calling signOut', async () => {
  const block = vi.fn((event: Event) => event.preventDefault());
  document.addEventListener('fieldbook:before-navigate', block);
  try {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AccountMenu
          user={{ id: 'user-1', email: 'learner@example.test' }}
          onImportBackup={() => {}}
          onExportBackup={() => {}}
          onLegal={() => {}}
        />
      </MemoryRouter>,
    );
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));

    expect(block).toHaveBeenCalledTimes(1);
    const request = (block.mock.calls[0][0] as CustomEvent<{ path: string; proceed: () => void }>).detail;
    expect(request.path).toBe('/sign-out');
    expect(signOut).not.toHaveBeenCalled();

    act(() => request.proceed());
    await waitFor(() => expect(signOut).toHaveBeenCalledWith('user-1'));
  } finally {
    document.removeEventListener('fieldbook:before-navigate', block);
  }
});
