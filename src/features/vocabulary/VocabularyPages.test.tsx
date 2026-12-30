import { beginAccountLoad, resetAccountIdentity, setAccountIdentity } from "../../storage/accountIdentity";
import { act, cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { VocabularyEntryPage, VocabularyPage, VocabularyProgressPage, VocabularyWordbooksPage, VocabularyNavigation, VocabularyWordsPage, VocabularyHistoryPage } from "./VocabularyPages";
import { VOCABULARY_CATALOG } from "../../domain/vocabulary/catalog";
import { restoreVocabularyItem } from "../../domain/vocabulary";
import type { VocabularyEntry, VocabularyReview, VocabularyState, VocabularyStore } from "../../domain/vocabulary/types";
import type { VocabularySessionRecord } from "../../domain/vocabulary/session";

type TestPagesState = VocabularyStore & { settings: Record<string, unknown> };
type TestPagesFb = {
  state: TestPagesState;
  stateRef: { current: TestPagesState };
  persistNow: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  openModal: ReturnType<typeof vi.fn>;
  loadVocabularyHistoryPage?: ReturnType<typeof vi.fn>;
  loadVocabularyCatalog?: ReturnType<typeof vi.fn>;
  setEditingVocabularyId?: ReturnType<typeof vi.fn>;
  setVocabularySeed?: ReturnType<typeof vi.fn>;
};

const { fb } = vi.hoisted(() => ({ fb: { current: null as unknown as TestPagesFb } }));
vi.mock("../../context/FieldbookContext", () => ({ useFieldbook: () => fb.current }));
vi.mock("../../domain/vocabulary/catalog", () => ({ VOCABULARY_CATALOG: { entries: [], books: [], units: [], memberships: [] } }));

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  const state = { settings:{dailyMinutes:30,days:[1,2,3,4,5,6,7]}, vocabulary: [], vocabularyStates: [], vocabularyEvidence: [], vocabularyReviews: [], vocabularyActivities: [], vocabularySessions: [], wordbookProgress: [], wordbookEnrollments: [], vocabularyImportBatches: [] } as unknown as TestPagesState;
  fb.current = { state, stateRef: { current: state }, persistNow: vi.fn(async () => true), toast: vi.fn(), openModal: vi.fn() };
  Object.assign(VOCABULARY_CATALOG, { entries: [], books: [], units: [], memberships: [] });
});
afterEach(() => { cleanup(); resetAccountIdentity(); });

test('a single history page omits pagination', () => {
  fixture();
  fb.current.state.vocabularySessions=[submitted(['one'])];
  render(<MemoryRouter><VocabularyHistoryPage/></MemoryRouter>);
  expect(screen.getByRole('link',{name:/Dictation.*Travel/})).toBeInTheDocument();
  expect(screen.queryByRole('navigation',{name:'Vocabulary history pages'})).not.toBeInTheDocument();
});

test('history loads metadata by page and source and retains a failed page for retry',async()=>{
  const row={id:'page-one',mode:'dictation',submittedAt:'2026-10-20T12:00:00Z',summary:{total:3,correct:2,incorrect:1},sourceSnapshot:{origin:'manual'},planId:'manual-task'};
  fb.current.loadVocabularyHistoryPage=vi.fn().mockResolvedValueOnce({rows:[row],total:21}).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({rows:[{...row,id:'page-two'}],total:21});
  render(<MemoryRouter><VocabularyHistoryPage/></MemoryRouter>);
  expect(await screen.findByText(/User arranged/,{selector:'.vocabulary-history-main > span'})).toBeInTheDocument();
  expect(fb.current.loadVocabularyHistoryPage).toHaveBeenCalledWith({source:'all',offset:0,limit:20});
  fireEvent.click(screen.getByRole('button',{name:'Next page'}));
  expect(await screen.findByText(/History could not be loaded/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Retry loading'}));
  expect(await screen.findByText('Page 2 of 2 · 21 sessions')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('combobox',{name:'Session source'}));
  fireEvent.click(screen.getByRole('option',{name:'User arranged'}));
  await waitFor(()=>expect(fb.current.loadVocabularyHistoryPage).toHaveBeenLastCalledWith({source:'manual',offset:0,limit:20}));
});

test('standalone vocabulary ranges include the entire first local day and exclude future results', () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 9, 14, 12));
  try {
    fixture();
    fb.current.state.vocabularyReviews = [
      { id: 'first-day', entryId: 'one', mode: 'definition', result: 'success', occurredAt: new Date(2026, 9, 8, 1).toISOString() } as unknown as VocabularyReview,
      { id: 'before-range', entryId: 'three', mode: 'definition', result: 'success', occurredAt: new Date(2026, 9, 7, 18).toISOString() } as unknown as VocabularyReview,
      { id: 'future', entryId: 'two', mode: 'definition', result: 'success', occurredAt: new Date(2026, 9, 15).toISOString() } as unknown as VocabularyReview,
    ];
    const view = render(<MemoryRouter initialEntries={['/vocabulary/progress?range=7']}><VocabularyProgressPage /></MemoryRouter>);
    fireEvent.click(screen.getByText('Recent practice results'));
    const results = view.container.querySelector('.vocabulary-evidence');
    expect(results).not.toBeNull();
    expect(within(results as HTMLElement).getByRole('link', { name: 'one' })).toBeInTheDocument();
    expect(within(results as HTMLElement).queryByRole('link', { name: 'two' })).not.toBeInTheDocument();
    expect(within(results as HTMLElement).queryByRole('link', { name: 'three' })).not.toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

test('new saved words have zero due review cards on every vocabulary overview', () => {
  fixture();
  for (const Page of [VocabularyPage, VocabularyWordsPage, VocabularyProgressPage]) {
    const view = render(<MemoryRouter><Page /></MemoryRouter>);
    expect(within(screen.getByText('Due cards').parentElement!).getByText('0')).toBeInTheDocument();
    view.unmount();
  }
});

test('vocabulary progress applies the date range while preserving the current word snapshot', () => {
  fixture();
  fb.current.state.vocabularyReviews = [
    { id: 'recent', entryId: 'one', mode: 'definition', response: 'Meaning', result: 'success', occurredAt: '2026-10-12' } as unknown as VocabularyReview,
    { id: 'old', entryId: 'two', mode: 'definition', response: 'Meaning', result: 'failure', occurredAt: '2026-01-01' } as unknown as VocabularyReview,
    { id: 'undated', entryId: 'three', mode: 'dictation', imported: true, result: 'success', occurredAt: null, updatedAt: '2026-10-12' } as unknown as VocabularyReview,
  ];
  const view = render(<MemoryRouter><VocabularyProgressPage embedded since={Date.parse('2026-10-06')} /></MemoryRouter>);
  fireEvent.click(screen.getByText('Recent practice results'));
  fireEvent.click(screen.getByText('Familiarity', {selector:'summary h3'}));
  const results = view.container.querySelector('.vocabulary-evidence')!;
  expect(within(results as HTMLElement).getByRole('link', { name: 'one' })).toBeInTheDocument();
  expect(within(results as HTMLElement).queryByRole('link', { name: 'two' })).not.toBeInTheDocument();
  expect(within(results as HTMLElement).queryByRole('link', { name: 'three' })).not.toBeInTheDocument();
  expect(within(screen.getByText('Entries').parentElement!).getByText('3')).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Vocabulary views' })).not.toBeInTheDocument();
  view.rerender(<MemoryRouter><VocabularyProgressPage embedded since={0} /></MemoryRouter>);
  expect(screen.getByText('Source date unavailable')).toBeInTheDocument();
  expect(within(view.container.querySelector('.vocabulary-evidence') as HTMLElement).getAllByRole('link')).toHaveLength(3);
});

test('vocabulary progress leads with summary and book coverage, then discloses ten recent results', () => {
  fixture();
  fb.current.state.vocabularyReviews=Array.from({length:12},(_,index)=>({id:`result-${index}`,entryId:index%2?'one':'two',mode:'definition',result:index<6?'success':index<10?'failure':'pending',occurredAt:new Date(2026,9,index+1,12).toISOString()})) as unknown as VocabularyReview[];
  const view=render(<MemoryRouter><VocabularyProgressPage embedded since={0}/></MemoryRouter>);
  const summary=view.container.querySelector('.vocabulary-stats')!;
  expect(within(summary as HTMLElement).getByText('Practice results').nextElementSibling).toHaveTextContent('12');
  expect(within(summary as HTMLElement).getByText('Words practised').nextElementSibling).toHaveTextContent('2');
  expect(within(summary as HTMLElement).getByText('Success rate').nextElementSibling).toHaveTextContent('60%');
  const details=[...view.container.querySelectorAll('.vocabulary-progress-detail')];
  expect(details).toHaveLength(3);
  details.forEach(detail=>expect(detail).not.toHaveAttribute('open'));
  const book=screen.getByRole('progressbar',{name:'IELTS source book studied words'});
  expect(book).toHaveAttribute('max','3');
  expect(book).toHaveAttribute('value','0');
  expect(book.compareDocumentPosition(details[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(screen.getByText('Recent practice results'));
  expect(within(view.container.querySelector('.vocabulary-evidence') as HTMLElement).getAllByRole('link')).toHaveLength(10);
  expect(screen.getByRole('link',{name:'View vocabulary history'})).toHaveAttribute('href','/vocabulary/history');
});

test('empty vocabulary keeps the add and filtered recovery actions', () => {
  fb.current.setEditingVocabularyId = vi.fn();
  fb.current.setVocabularySeed = vi.fn();
  const view = render(<MemoryRouter><VocabularyWordsPage /></MemoryRouter>);
  expect(screen.getByRole('button', { name: 'Add vocabulary' })).toHaveClass('primary');
  expect(screen.getByRole('button', { name: 'Import' })).toBeVisible();
  fireEvent.click(within(screen.getByText('No vocabulary saved yet.').closest('.async-state') as HTMLElement).getByRole('button', { name: 'Add vocabulary' }));
  expect(fb.current.openModal).toHaveBeenCalledWith('vocabulary');
  expect(fb.current.setEditingVocabularyId).toHaveBeenCalledWith(null);
  view.unmount();
  fixture();
  render(<MemoryRouter initialEntries={['/vocabulary/words?search=unmatched']}><VocabularyWordsPage /></MemoryRouter>);
  expect(screen.getByText('No vocabulary matches these filters.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Add vocabulary' })).toHaveClass('primary');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByRole('checkbox', { name: 'Select one' })).toBeInTheDocument();
});

test('opening history results carries the history list as its actual origin',()=>{
  fixture();fb.current.state.vocabularySessions=[submitted(['one'])];
  function ResultOrigin(){return <output>{useLocation().state?.vocabularyReturn?.url || 'No return origin'}</output>;}
  render(<MemoryRouter initialEntries={['/vocabulary/history']}><Routes><Route path='/vocabulary/history' element={<VocabularyHistoryPage/>}/><Route path='/vocabulary/history/:sessionId' element={<ResultOrigin/>}/></Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole('link',{name:/Dictation.*Travel/}));
  expect(screen.getByText('/vocabulary/history')).toBeInTheDocument();
});
function fixture() {
  Object.assign(VOCABULARY_CATALOG, {
    books: [{ id: "book", title: "IELTS source book", contentStatus: "available" }],
    units: [
      { id: "chapter", bookId: "book", title: "Travel", kind: "chapter", order: 0 },
      { id: "later", bookId: "book", parentId: "chapter", title: "Group 1", kind: "group", order: 1 },
      { id: "first", bookId: "book", parentId: "chapter", title: "Group 1", kind: "group", order: 0 },
    ],
    memberships: [
      { entryId: "two", bookId: "book", unitId: "first", order: 1 },
      { entryId: "one", bookId: "book", unitId: "first", order: 0 },
      { entryId: "two", bookId: "book", unitId: "later", order: 0 },
      { entryId: "three", bookId: "book", unitId: "later", order: 1 },
    ],
  });
  fb.current.state.vocabulary = ["one", "two", "three"].map(id => ({ id, term: id, meaning: "Meaning", category: "word", tags: [], sources: [{ type: "wordbook", id, bookId: "book", unitId: id === "three" ? "later" : "first" }], senses: [{ id: "sense", definition: "Meaning", example: "An example.", pos: "noun" }], createdAt: "2026-01-01", updatedAt: "2026-01-01" })) as unknown as VocabularyEntry[];
  fb.current.state.wordbookEnrollments = [{ bookId: "book" }] as unknown as VocabularyStore['wordbookEnrollments'];
}
function showBook() {
  return render(<MemoryRouter initialEntries={["/vocabulary/wordbooks?bookId=book"]}><VocabularyWordbooksPage /></MemoryRouter>);
}
function submitted(ids: string[], options: Record<string, unknown> = {}): VocabularySessionRecord {
  return { id: "session", mode: "dictation", status: "submitted", filter: { bookId: "book", unitId: "first", dueOnly: false }, entryIds: ids, results: ids.map(entryId => ({ entryId, response: "an attempt", result: "failure" })), submittedAt: "2026-10-10", ...options } as unknown as VocabularySessionRecord;
}

test('history rows identify group, full submission time and graded outcome independently', () => {
  fixture();
  fb.current.state.vocabularySessions = [submitted(['one'], {submittedAt:'2026-10-12T10:20:00Z',summary:{total:1,correct:0,incorrect:1,pending:0},selection:{kind:'unit',bookId:'book',unitId:'first'}})];
  render(<MemoryRouter><VocabularyHistoryPage /></MemoryRouter>);
  const row = screen.getByRole('link', {name:/Dictation.*Travel/});
  expect(within(row).getByText('0 correct · 1 incorrect')).toBeInTheDocument();
  expect(row.querySelector('time')).toHaveAttribute('dateTime','2026-10-12T10:20:00Z');
  expect(row).toHaveAttribute('href','/vocabulary/history/session');
});

test("pending source hierarchy retains loading failure and never claims zero-word completion", async () => {
  Object.assign(VOCABULARY_CATALOG, { books: [{ id: "book", title: "IELTS source book", contentStatus: "starter" }], units: [{ id: "group", bookId: "book", title: "Group 1", totalSourceWords: 100, contentStatus: "pending" }], memberships: [] });
  fb.current.loadVocabularyCatalog = vi.fn(async () => false);
  showBook();
  expect(await screen.findByText("100 source words | Content pending")).toBeInTheDocument();
  expect(screen.queryByText("Studied 0/0")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Learn words/ })).not.toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Retry catalog" })).toBeInTheDocument();
});

test("book continue selects first source group and chapter counts deduplicate descendants", () => {
  fixture(); showBook();
  expect(screen.getByRole("link", { name: /Start first group/ })).toHaveAttribute("href", "/vocabulary/wordbooks/book/groups/first/learn");
  const chapter = screen.getByText("Travel").closest("details")!;
  expect(within(chapter).getByText("3 words · 0/2 groups studied")).toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: /Learn words/ }).map(link => link.getAttribute("href"))).toEqual([
    "/vocabulary/wordbooks/book/groups/first/learn", "/vocabulary/wordbooks/book/groups/later/learn",
  ]);
  expect(within(chapter).getAllByText("IELTS source book / Travel / Group 1")).toHaveLength(2);
});

test("whole persisted attempts advance continue while imported per-word progress and partial sessions do not", () => {
  fixture();
  fb.current.state.wordbookProgress = [{ bookId: "book", unitId: "first", status: "completed", completedEntryIds: ["one", "two"] }] as unknown as VocabularyStore['wordbookProgress'];
  fb.current.state.vocabularySessions = [submitted(["one"])];
  const view = showBook();
  expect(screen.getByRole("link", { name: /Start first group/ })).toHaveAttribute("href", expect.stringContaining("/groups/first/learn"));
  fb.current.state.vocabularySessions = [submitted(["one", "two"])];
  view.rerender(<MemoryRouter initialEntries={["/vocabulary/wordbooks?bookId=book"]}><VocabularyWordbooksPage /></MemoryRouter>);
  expect(screen.getByRole("link", { name: /Continue study/ })).toHaveAttribute("href", expect.stringContaining("/groups/later/learn"));
  expect(screen.getByText("3 words · 1/2 groups studied")).toBeInTheDocument();
});

test("blank answers and audio listening do not complete an assessed study group", () => {
  fixture();
  fb.current.state.vocabularySessions = [submitted(["one", "two"], { results: [{ entryId: "one", response: "one" }, { entryId: "two", response: "" }] }), submitted(["one", "two"], { mode: "audio" })];
  showBook();
  expect(screen.getByRole("link", { name: /Start first group/ })).toHaveAttribute("href", expect.stringContaining("/groups/first/learn"));
});

test('first-run vocabulary gives one wordbook action and explains the next step', async () => {
  render(<MemoryRouter><VocabularyPage /></MemoryRouter>);
  const choose = await screen.findByRole('link', {name:'Choose a wordbook'});
  expect(choose).toHaveAttribute('href','/vocabulary/wordbooks');
  expect(choose).toHaveClass('primary');
  expect(screen.getAllByRole('link').filter(link=>link.getAttribute('href')==='/vocabulary/wordbooks')).toEqual([choose]);
  expect(screen.getByText('Choose a wordbook, then learn your first group. Your next learning and review tasks will appear here.')).toBeInTheDocument();
  expect(screen.queryByRole('navigation',{name:'More vocabulary tasks'})).not.toBeInTheDocument();
  expect(screen.queryByText('Due cards')).not.toBeInTheDocument();
});

test("a learner overview retains separate wordbook study and vocabulary review entry routes", () => {
  fixture();
  fb.current.state.wordbookEnrollments = [];
  render(<MemoryRouter initialEntries={['/vocabulary']}><VocabularyPage /></MemoryRouter>);
  const tasks = within(screen.getByRole('navigation', {name:'Vocabulary views'}));
  expect(tasks.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  expect(tasks.getByRole("link", { name: 'Wordbooks' })).toHaveAttribute("href", "/vocabulary/wordbooks");
  expect(tasks.getByRole("link", { name: 'Review' })).toHaveAttribute("href", "/vocabulary/review");
  expect(tasks.getByRole('link', { name: 'My words' })).toHaveAttribute('href', '/vocabulary/words');
  expect(tasks.getByRole('link', { name: 'History' })).toHaveAttribute('href', '/vocabulary/history');
  expect(screen.queryByRole('navigation', {name:'More vocabulary tasks'})).not.toBeInTheDocument();
  expect(screen.getByText('Saved words')).toBeInTheDocument();
});

test('removing all words and wordbooks preserves an existing learner history overview', async () => {
  fb.current.state.vocabularySessions = [submitted(['removed-word'])];
  render(<MemoryRouter><VocabularyPage /></MemoryRouter>);
  await waitFor(() => expect(screen.getByRole('navigation', {name:'Vocabulary views'})).toBeInTheDocument());
  expect(screen.getByRole('link', {name:'History'})).toHaveAttribute('href','/vocabulary/history');
  expect(screen.queryByRole('region', {name:'Get started with vocabulary'})).not.toBeInTheDocument();
});

test('vocabulary home recommends the enrolled group instead of word management', async () => {
  fixture();
  fb.current.state.vocabulary = [];
  render(<MemoryRouter initialEntries={['/vocabulary']}><VocabularyPage /></MemoryRouter>);
  const link=await screen.findByRole('link', { name: /Start learning/ });
  const target=new URL(link.getAttribute('href')!, 'http://localhost');
  expect(target.pathname).toBe('/vocabulary/wordbooks/book/groups/first/learn');
  expect(JSON.parse(target.searchParams.get('selectedEntryIds')!)).toEqual(['one','two']);
  expect(screen.queryByRole('button', { name: 'Add vocabulary' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'My words' })).toHaveAttribute('href', '/vocabulary/words');
});

test("progress keeps studied coverage separate from mastery and imported history", () => {
  fixture();
  fb.current.state.wordbookProgress = [{ bookId: "book", unitId: "later", completedEntryIds: ["three"], status: "imported-summary" }] as unknown as VocabularyStore['wordbookProgress'];
  fb.current.state.vocabularySessions = [submitted(["one", "two"])];
  render(<MemoryRouter><VocabularyProgressPage /></MemoryRouter>);
  expect(screen.getByText("Studied 2/3 words · 1/2 groups")).toBeInTheDocument();
  expect(screen.getByText("Mastered 0/3 words")).toBeInTheDocument();
});


test("the wordbook card and Progress report the same word total while the bundled starter sample is still loaded", () => {
  fixture();
  VOCABULARY_CATALOG.units.push({ id: "starter", bookId: "book", title: "Editorial starter selection", kind: "starter", order: -1 } as unknown as (typeof VOCABULARY_CATALOG.units)[number]);
  VOCABULARY_CATALOG.memberships.push({ entryId: "sample", bookId: "book", unitId: "starter", order: 0 } as unknown as (typeof VOCABULARY_CATALOG.memberships)[number]);
  const view = render(<MemoryRouter initialEntries={["/vocabulary/wordbooks"]}><VocabularyWordbooksPage /></MemoryRouter>);
  const card = screen.getByRole("heading", { name: "IELTS source book" }).closest("article")!;
  expect(within(card).getByText("3 words · 1 chapter · 2 groups")).toBeInTheDocument();
  view.unmount();
  render(<MemoryRouter><VocabularyProgressPage /></MemoryRouter>);
  expect(screen.getByText("Studied 0/3 words · 0/2 groups")).toBeInTheDocument();
  expect(screen.getByText("Mastered 0/3 words")).toBeInTheDocument();
  cleanup();
  showBook();
  expect(screen.getByText("3 words · 1 chapter · 2 groups")).toBeInTheDocument();
  expect(screen.queryByText("Editorial starter selection")).not.toBeInTheDocument();
});

test("explicit unit sessions count answered production without treating pending verification as mastery", () => {
  fixture();
  fb.current.state.vocabularySessions = [submitted(["one", "two"], { mode: "production", filter: {}, selection: { kind: "unit", bookId: "book", unitId: "first" }, results: [{ entryId: "one", response: "A sentence.", result: "pending" }, { entryId: "two", response: "Another sentence.", result: "pending" }] })];
  showBook();
  expect(screen.getByRole("link", { name: /Continue study/ })).toHaveAttribute("href", expect.stringContaining("/groups/later/learn"));
});

test('an older source for another sense keeps group practice and the next recommendation available', async () => {
  fixture();
  const entry = fb.current.state.vocabulary[0];
  entry.sources[0].senseId = 'other';
  entry.senses.push({ id: 'other', definition: 'An earlier meaning.', example: '', pos: 'noun' });
  const before = structuredClone(entry);
  const fetchStub = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ entries: [] }) } as Response);
  try {
    render(<MemoryRouter initialEntries={['/vocabulary/entry/one?bookId=book&unitId=first&senseId=sense']}>
      <Routes><Route path="/vocabulary/entry/:id" element={<VocabularyEntryPage />} /></Routes>
    </MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Choose a mode' })).toBeEnabled();
    const next = screen.getByRole('region', { name: 'Next practice' });
    const link = within(next).getByRole('link', { name: /^Practise / });
    const query = new URL(link.getAttribute('href')!, 'https://example.test').searchParams;
    expect(Object.fromEntries(query)).toMatchObject({ bookId: 'book', unitId: 'first', senseId: 'sense' });
    expect(entry).toEqual(before);
    expect(fb.current.persistNow).not.toHaveBeenCalled();
  } finally { fetchStub.mockRestore(); }
});

test("entry details omit raw source context and retain review history", async () => {
  fixture();
  fb.current.state.vocabulary[0].sources[0].context = "A source passage.";
  const fetchStub = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ entries: [] }) } as Response);
  render(<MemoryRouter initialEntries={["/vocabulary/entry/one"]}><Routes><Route path="/vocabulary/entry/:id" element={<VocabularyEntryPage />} /></Routes></MemoryRouter>);
  expect(screen.getByRole("link", { name: /Practise this word/ })).toHaveAttribute("href", "/vocabulary/review?entryId=one&dueOnly=false&returnTo=%2Fvocabulary%2Fentry%2Fone&senseId=sense");
  expect(screen.queryByText("Source context")).not.toBeInTheDocument();
  expect(screen.queryByText("A source passage.")).not.toBeInTheDocument();
  expect(screen.getByText("Learning history (0)").closest("details")).not.toHaveAttribute("open");
  await screen.findByText("No additional dictionary senses available.");
  fetchStub.mockRestore();
});

test.each([
  ['/vocabulary/review?sessionId=saved&resultFilter=incorrect', 'Back to session word list'],
  ['https://example.com', 'My vocabulary'],
  ['//example.com/vocabulary/review', 'My vocabulary'],
  ['/vocabulary/review\\evil', 'My vocabulary'],
])('entry return link preserves a safe session context: %s', async (returnTo, title) => {
  fixture();
  const fetchStub = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ entries: [] }) } as Response);
  render(<MemoryRouter initialEntries={[`/vocabulary/entry/one?returnTo=${encodeURIComponent(returnTo)}`]}><Routes><Route path="/vocabulary/entry/:id" element={<VocabularyEntryPage />} /></Routes></MemoryRouter>);
  expect(screen.getByRole('link', { name: title })).toHaveAttribute('href', title === 'My vocabulary' ? '/vocabulary' : returnTo);
  await screen.findByText('No additional dictionary senses available.');
  fetchStub.mockRestore();
});


test("group study keeps the wordbook navigation entry active", () => {
  render(<MemoryRouter initialEntries={["/vocabulary/study?bookId=book&unitId=first"]}><VocabularyNavigation /></MemoryRouter>);
  expect(screen.getByRole("link", { name: "Wordbooks" })).toHaveAttribute("aria-current", "page");
});

test.each(['account change', 'same account reload', 'unmount', 'catalogue failure'] as const)(
  'joining a wordbook stops after %s during loading',
  async reason => {
    fixture();
    setAccountIdentity('one');
    fb.current.state.wordbookEnrollments = [];
    let finish!: (loaded: boolean) => void;
    const pending = new Promise<boolean>(resolve => { finish = resolve; });
    fb.current.loadVocabularyCatalog = vi.fn().mockResolvedValueOnce(true).mockReturnValueOnce(pending);
    const view = showBook();
    const add = screen.getByRole('button', { name: 'Add wordbook' });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    expect(fb.current.loadVocabularyCatalog).toHaveBeenCalledTimes(2);
    if (reason === 'account change') setAccountIdentity('two');
    if (reason === 'same account reload') beginAccountLoad();
    if (reason === 'unmount') view.unmount();
    await act(async () => { finish(reason !== 'catalogue failure'); await pending; });
    expect(fb.current.persistNow).not.toHaveBeenCalled();
    expect(fb.current.stateRef.current.wordbookEnrollments).toEqual([]);
    expect(fb.current.toast).not.toHaveBeenCalled();
    if (reason === 'catalogue failure') {
      expect(screen.getByRole('alert')).toHaveTextContent('Catalog could not be loaded');
      expect(add).toBeEnabled();
    }
  },
);

test('joining uses the latest state, saves only enrollment data and discards success feedback after a reload', async () => {
  fixture();
  setAccountIdentity('one');
  fb.current.state.wordbookEnrollments = [];
  let finish!: (saved: boolean) => void;
  const pending = new Promise<boolean>(resolve => { finish = resolve; });
  fb.current.persistNow.mockReturnValueOnce(pending);
  showBook();
  fireEvent.click(screen.getByRole('button', { name: 'Add wordbook' }));
  const concurrent = { ...fb.current.state, settings: { dailyMinutes: 42 }, drafts: { recent: { text: 'Working' } } };
  fb.current.stateRef.current = concurrent;
  await waitFor(() => expect(fb.current.persistNow).toHaveBeenCalledOnce());
  expect(fb.current.persistNow).toHaveBeenCalledWith(
    expect.objectContaining({ wordbookEnrollments: [expect.objectContaining({ bookId: 'book' })] }),
    { collections: ['wordbookEnrollments', 'vocabulary', 'vocabularyStates'] },
  );
  expect(fb.current.persistNow.mock.calls[0][0].drafts).toBe(concurrent.drafts);
  expect(concurrent.wordbookEnrollments).toEqual([]);
  beginAccountLoad();
  await act(async () => { finish(true); await pending; });
  expect(fb.current.toast).not.toHaveBeenCalled();
});

test("failed enrollment save offers an actionable error", async () => {
  fixture();
  fb.current.state.wordbookEnrollments = [];
  fb.current.persistNow.mockResolvedValue(false);
  showBook();
  fireEvent.click(screen.getByRole("button", { name: "Add wordbook" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Wordbook could not be saved. Retry adding it.");
});

test("archived state overrides catalog words so a complete remaining group advances continue", () => {
  fixture();
  VOCABULARY_CATALOG.entries = structuredClone(fb.current.state.vocabulary);
  fb.current.state.vocabulary[0].tags = ["archived"];
  fb.current.state.vocabularySessions = [submitted(["two"])];
  showBook();
  expect(screen.getByRole("link", { name: /Continue study/ })).toHaveAttribute("href", expect.stringContaining("/groups/later/learn"));
  expect(screen.getByText("1 archived word excluded from study")).toBeInTheDocument();
  expect(screen.getByText("3 words · 1/2 groups studied")).toBeInTheDocument();
  cleanup();
  render(<MemoryRouter><VocabularyProgressPage /></MemoryRouter>);
  expect(screen.getByText("Studied 1/3 words · 1/2 groups")).toBeInTheDocument();
});

test("entirely archived groups are excluded from continue rather than marked studied", () => {
  fixture();
  fb.current.state.vocabulary[0].tags = ["archived"];
  fb.current.state.vocabulary[1].tags = ["archived"];
  fb.current.state.vocabularySessions = [submitted(["one", "two"])];
  showBook();
  expect(screen.getByRole("link", { name: /Start first group/ })).toHaveAttribute("href", expect.stringContaining("/groups/later/learn"));
  expect(screen.getByText("2 words · Archived · Excluded from study")).toBeInTheDocument();
  expect(screen.getAllByRole("link", { name: /Learn words/ })).toHaveLength(1);
  expect(screen.getByText("0/1 available groups studied")).toBeInTheDocument();
});

test("catalog archived fallback is excluded but mode-ineligible nonarchived words still require an attempt", () => {
  fixture();
  VOCABULARY_CATALOG.entries = [structuredClone(fb.current.state.vocabulary[0])];
  VOCABULARY_CATALOG.entries[0].tags = ["archived"];
  fb.current.state.vocabulary = fb.current.state.vocabulary.slice(1);
  fb.current.state.vocabularySessions = [submitted(["two"])];
  const view = showBook();
  expect(screen.getByRole("link", { name: /Continue study/ })).toHaveAttribute("href", expect.stringContaining("/groups/later/learn"));
  // Restoring a nonarchived word with no task for the selected mode must not silently complete it.
  fb.current.state.vocabulary.push({ ...VOCABULARY_CATALOG.entries[0], tags: [], senses: [] } as unknown as VocabularyEntry);
  view.rerender(<MemoryRouter initialEntries={["/vocabulary/wordbooks?bookId=book"]}><VocabularyWordbooksPage /></MemoryRouter>);
  expect(screen.getByRole("link", { name: /Start first group/ })).toHaveAttribute("href", expect.stringContaining("/groups/first/learn"));
});

test("an all-archived book has no study continuation or vacuous completion claim", () => {
  fixture();
  fb.current.state.vocabulary.forEach((entry: VocabularyEntry) => { entry.tags = ["archived"]; });
  fb.current.state.vocabularySessions = [submitted(["one", "two", "three"])];
  showBook();
  expect(screen.queryByRole("link", { name: /Start first group|Continue study|Study again|Study group|Restudy group|Continue chapter/ })).not.toBeInTheDocument();
  expect(screen.getByText("All available words are archived. Restore a word to study this book.")).toBeInTheDocument();
});


test("reliable historical zero-grade group advances continue", () => {
  fixture(); fb.current.state.wordbookProgress = [{bookId:'book',unitId:'first',sourceRecord:{id:'attempt',correct_rate:'0',book_hierarchy_id:'first'}} as unknown as VocabularyStore['wordbookProgress'][number]];
  showBook(); expect(screen.getByRole('link',{name:/Continue study/})).toHaveAttribute('href',expect.stringContaining('/groups/later/learn'));
});
test("my words restores searchable route filters without overview entryways", () => {
  fixture(); render(<MemoryRouter initialEntries={['/vocabulary/words?search=one']}><VocabularyWordsPage /></MemoryRouter>);
  expect(screen.getByRole('heading',{name:'My words'})).toBeInTheDocument();
  expect(screen.queryByRole('link',{name:/Study wordbooks/})).not.toBeInTheDocument();
  expect(screen.getByRole('link',{name:'one'})).toHaveAttribute('href',expect.stringContaining('returnTo='));
});

test('my words marks missing definitions as pending using saved senses and keeps Edit available', () => {
  fixture();
  const [pending, ready, mixed] = fb.current.state.vocabulary;
  Object.assign(pending, { meaning: 'An old summary', senses: [{ ...pending.senses[0], definition: '  \n  ' }], enrichmentPending: false });
  ready.enrichmentPending = true;
  Object.assign(mixed, { senses: [{ ...mixed.senses[0], id: 'blank', definition: '' }, { ...mixed.senses[0], id: 'defined', definition: 'A saved second meaning.' }], enrichmentPending: true });
  fb.current.setEditingVocabularyId = vi.fn();
  fb.current.setVocabularySeed = vi.fn();
  render(<MemoryRouter initialEntries={['/vocabulary/words']}><VocabularyWordsPage /></MemoryRouter>);

  const pendingRow = screen.getByRole('link', { name: 'one' }).closest('[role="listitem"]') as HTMLElement;
  expect(within(pendingRow).getByText('Pending definition')).toBeInTheDocument();
  expect(within(pendingRow).getByText('Use Edit to add a meaning before practice.')).toBeInTheDocument();
  expect(screen.getAllByText('Pending definition')).toHaveLength(1);
  expect(screen.getByText('A saved second meaning.')).toBeInTheDocument();
  fireEvent.click(within(pendingRow).getByRole('button', { name: 'Edit one' }));
  expect(fb.current.setEditingVocabularyId).toHaveBeenCalledWith('one');
  expect(fb.current.setVocabularySeed).toHaveBeenCalledWith(pending);
  expect(fb.current.openModal).toHaveBeenCalledWith('vocabulary');
});

test('my words restores pending-definition and source filters through browser history', () => {
  fixture();
  const [pending, ready, otherSource] = fb.current.state.vocabulary;
  Object.assign(pending, { senses: [], sources: [{ type: 'reading', id: 'reading-pending' }] });
  ready.sources = [{ type: 'reading', id: 'reading-ready' }];
  otherSource.senses = [{ ...otherSource.senses[0], definition: '' }];
  render(<MemoryRouter initialEntries={['/vocabulary/words?source=reading&readiness=pending']}><VocabularyWordsPage /><WordRouteControls /></MemoryRouter>);

  expect(screen.getByRole('combobox', { name: 'Practice readiness' })).toHaveTextContent('Pending definition');
  expect(screen.getByRole('combobox', { name: 'Source' })).toHaveTextContent('Reading');
  const word = screen.getByRole('link', { name: 'one' });
  const target = new URL(word.getAttribute('href')!, 'https://fieldbook.invalid');
  expect(target.searchParams.get('returnTo')).toBe('/vocabulary/words?source=reading&readiness=pending');
  expect(screen.queryByRole('link', { name: 'two' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'three' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Open second filter' }));
  expect(screen.getByRole('combobox', { name: 'Practice readiness' })).toHaveTextContent('All words');
  expect(screen.getByRole('link', { name: 'two' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
  expect(screen.getByRole('combobox', { name: 'Practice readiness' })).toHaveTextContent('Pending definition');
  expect(screen.getByRole('link', { name: 'one' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'two' })).not.toBeInTheDocument();
});

test('changing practice readiness resets page and selection while preserving source filters', () => {
  fixture();
  const template = fb.current.state.vocabulary[0];
  fb.current.state.vocabulary = [
    ...Array.from({ length: 101 }, (_, index) => ({ ...template, id: `word-${index}`, term: `word${index}`, sources: [{ type: 'reading' as const, id: `reading-${index}` }], enrichmentPending: true })),
    { ...template, id: 'pending', term: 'unfinished', senses: [], sources: [{ type: 'reading' as const, id: 'reading-pending' }], enrichmentPending: false },
    { ...template, id: 'other', term: 'other', senses: [], sources: [{ type: 'listening' as const, id: 'listening-pending' }] },
  ];
  render(<MemoryRouter initialEntries={['/vocabulary/words?source=reading&page=1&marker=keep']}><VocabularyWordsPage /><WordRouteControls /></MemoryRouter>);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select word100' }));
  expect(screen.getByText('1 selected')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('combobox', { name: 'Practice readiness' }));
  fireEvent.click(screen.getByRole('option', { name: 'Pending definition' }));
  expect(screen.getByRole('link', { name: 'unfinished' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'other' })).not.toBeInTheDocument();
  expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Words URL')).toHaveTextContent('source=reading');
  expect(screen.getByLabelText('Words URL')).toHaveTextContent('readiness=pending');
  expect(screen.getByLabelText('Words URL')).toHaveTextContent('marker=keep');
  expect(screen.getByLabelText('Words URL')).not.toHaveTextContent('page=');
  fireEvent.click(screen.getByRole('combobox', { name: 'Practice readiness' }));
  fireEvent.click(screen.getByRole('option', { name: 'Ready to practise' }));
  expect(screen.getByRole('link', { name: 'word0' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'unfinished' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Words URL')).toHaveTextContent('readiness=ready');
  fireEvent.click(screen.getByRole('combobox', { name: 'Practice readiness' }));
  fireEvent.click(screen.getByRole('option', { name: 'All words' }));
  expect(screen.getByLabelText('Words URL')).not.toHaveTextContent('readiness=');
});

test('clear word filters resets practice readiness and preserves unrelated URL state', () => {
  fixture();
  render(<MemoryRouter initialEntries={['/vocabulary/words?search=missing&status=mastered&source=reading&skill=reading&readiness=pending&page=1&marker=keep']}><VocabularyWordsPage /><WordRouteControls /></MemoryRouter>);
  expect(screen.getByText('No vocabulary matches these filters.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(screen.getByRole('combobox', { name: 'Practice readiness' })).toHaveTextContent('All words');
  expect(screen.getByRole('checkbox', { name: 'Select one' })).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Select two' })).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Select three' })).toBeInTheDocument();
  expect(screen.getByLabelText('Words URL')).toHaveTextContent(/^\?marker=keep$/);
});

test("history links submitted sessions to independent result routes", () => {
  fixture(); fb.current.state.vocabularySessions=[submitted(['one'])];
  render(<MemoryRouter><VocabularyHistoryPage/></MemoryRouter>);
  expect(screen.getByRole('link',{name:/Dictation/})).toHaveAttribute('href','/vocabulary/history/session');
});

test("wordbooks have no progress import action",()=>{fixture();showBook();expect(screen.queryByRole('button',{name:/Import wordbook progress/})).not.toBeInTheDocument();});

test("vocabulary progress keeps backup export out of the page",()=>{render(<MemoryRouter><VocabularyProgressPage/></MemoryRouter>);expect(screen.queryByRole('button',{name:/Export progress/})).not.toBeInTheDocument();});


function WordRouteControls() {
  const navigate = useNavigate(); const location = useLocation();
  return <><button onClick={() => navigate('/vocabulary/words?search=two')}>Open second filter</button><button onClick={() => navigate(-1)}>Browser back</button><output aria-label="Words URL">{location.search}</output></>;
}

test('my words follows browser history and clamps invalid page numbers', async () => {
  fixture(); render(<MemoryRouter initialEntries={['/vocabulary/words?search=one&page=999']}><VocabularyWordsPage /><WordRouteControls /></MemoryRouter>);
  expect(screen.getByRole('link', { name: 'one' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Search vocabulary' })).toHaveValue('one');
  expect(screen.getByLabelText('Words URL')).toHaveTextContent('page=0');
  fireEvent.click(screen.getByRole('button', { name: 'Open second filter' }));
  expect(screen.getByRole('textbox', { name: 'Search vocabulary' })).toHaveValue('two');
  expect(screen.getByRole('link', { name: 'two' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Browser back' }));
  expect(screen.getByRole('textbox', { name: 'Search vocabulary' })).toHaveValue('one');
  expect(screen.getByRole('link', { name: 'one' })).toBeInTheDocument();
});

test('my words selects rows through 44 px check chips and labels familiarity you set in one place', () => {
  fixture();
  fb.current.state.vocabularyStates = [{ id: 'one-state', entryId: 'one', senseId: 'sense', manualStatus: 'mastered', statusSource: 'manual', dimensions: {}, cards: {}, wrong: { active: false, modes: {} }, reviewCount: 0 } as unknown as VocabularyState];
  render(<MemoryRouter initialEntries={['/vocabulary/words']}><VocabularyWordsPage /></MemoryRouter>);
  const box = screen.getByRole('checkbox', { name: 'Select one' });
  expect(box.closest('label')).toHaveClass('check-chip');
  expect(screen.getByRole('checkbox', { name: 'Select visible' }).closest('label')).toHaveClass('check-chip');
  fireEvent.click(box);
  expect(screen.getByText('1 selected')).toBeInTheDocument();
  const row = box.closest('[role="listitem"]') as HTMLElement;
  expect(within(row).getByText('Mastered · set by you')).toBeInTheDocument();
  expect(within(row).getByRole('button', { name: 'Play UK pronunciation of one' })).toHaveClass('vocabulary-play-button');
});

test('changing word pages clears the selection and failed bulk saves offer a retry', async () => {
  fixture(); const template = fb.current.state.vocabulary[0];
  fb.current.state.vocabulary = Array.from({ length: 101 }, (_, index) => ({ ...template, id: `word-${index}`, term: `word${index}` }));
  render(<MemoryRouter initialEntries={['/vocabulary/words']}><VocabularyWordsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select word0' }));
  expect(screen.getByText('1 selected')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select word100' }));
  fb.current.persistNow.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save familiarity');
  expect(screen.getByText('1 selected')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry familiarity save' }));
  await waitFor(() => expect(screen.queryByText('1 selected')).not.toBeInTheDocument());
  expect(fb.current.persistNow).toHaveBeenCalledTimes(2);
});


test('a failed filtered bulk operation stays retryable after optimistic rows disappear', async () => {
  fixture(); const view = render(<MemoryRouter initialEntries={['/vocabulary/words?status=new']}><VocabularyWordsPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Select visible' }));
  fb.current.persistNow.mockImplementationOnce(async (draft: TestPagesState) => { fb.current.state = draft; fb.current.stateRef.current = draft; return false; });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save familiarity');
  view.rerender(<MemoryRouter initialEntries={['/vocabulary/words?status=new']}><VocabularyWordsPage /></MemoryRouter>);
  expect(screen.getByText('No vocabulary matches these filters.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Retry familiarity save' }));
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  expect(fb.current.persistNow).toHaveBeenCalledTimes(2);
  expect(fb.current.persistNow.mock.calls[1][0].vocabularyStates).toHaveLength(3);
});

test('words and entry pages render orthogonal Productive Use badge and Leech confusion check', () => {
  fixture();
  const entryOne = fb.current.state.vocabulary[0];
  entryOne.senses[0].distinctions = ['Distinction note for one.'];
  fb.current.state.vocabularyStates = [
    {
      id: 'one-state',
      entryId: 'one',
      senseId: 'sense',
      manualStatus: 'new',
      statusSource: 'automatic',
      dimensions: {
        meaning: { successes: 3, failures: 0, partials: 0, firstSuccessAt: '2026-10-01T00:00:00Z', lastSuccessAt: '2026-10-03T00:00:00Z' },
        listening: { successes: 3, failures: 0, partials: 0, firstSuccessAt: '2026-10-01T00:00:00Z', lastSuccessAt: '2026-10-03T00:00:00Z' },
        spelling: { successes: 3, failures: 0, partials: 0, firstSuccessAt: '2026-10-01T00:00:00Z', lastSuccessAt: '2026-10-03T00:00:00Z' },
        usage: { successes: 2, failures: 0, partials: 0, firstSuccessAt: '2026-10-01T00:00:00Z', lastSuccessAt: '2026-10-03T00:00:00Z' },
      },
      cards: {},
      wrong: { active: false, successesSinceFailure: 0, modes: {} },
      verifiedProduction: { successes: 2 },
      leech: { active: true, lapses: 5, detectedAt: '2026-10-10T00:00:00Z' },
      reviewCount: 11,
    } as unknown as VocabularyState,
  ];
  const view = render(<MemoryRouter initialEntries={['/vocabulary/words']}><VocabularyWordsPage /></MemoryRouter>);
  const row = screen.getByRole('checkbox', { name: 'Select one' }).closest('[role="listitem"]') as HTMLElement;
  const productiveBadge = within(row).getByText(/Productive:\s*Verified/i);
  const leechBadge = within(row).getByText(/Leech/i);
  expect(productiveBadge).toHaveClass('pill', 'green');
  expect(productiveBadge).not.toHaveClass('badge');
  expect(leechBadge).toHaveClass('pill', 'red', 'vocabulary-leech-badge');
  expect(leechBadge).not.toHaveClass('badge');
  view.unmount();

  render(
    <MemoryRouter initialEntries={['/vocabulary/words/one']}>
      <Routes>
        <Route path="/vocabulary/words/:entryId" element={<VocabularyEntryPage />} />
      </Routes>
    </MemoryRouter>,
  );
  const entryProductive = screen.getByText(/Productive:\s*Verified/i);
  const entryLeech = screen.getByText(/Leech · Confusion check/i);
  expect(entryProductive).toHaveClass('pill', 'green');
  expect(entryProductive).not.toHaveClass('badge');
  expect(entryLeech).toHaveClass('pill', 'red');
  expect(entryLeech).not.toHaveClass('badge');
  expect(screen.getByRole('note', { name: 'Leech confusion check' })).toHaveClass('vocabulary-leech-callout');
  expect(screen.getByText('Distinction note for one.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Edit' })).toHaveAttribute('type', 'button');
  expect(screen.getByRole('button', { name: 'Archive vocabulary' })).toHaveAttribute('type', 'button');
});

test('restoreVocabularyItem removes archived tag and archived entry page offers Restore to My words', async () => {
  fixture();
  const entry = fb.current.state.vocabulary[0];
  entry.tags = ['academic', 'archived'];
  const store = structuredClone(fb.current.state);
  expect(restoreVocabularyItem(store, entry.id)).toBe(true);
  expect(store.vocabulary[0].tags).toEqual(['academic']);
  expect(restoreVocabularyItem(store, 'missing-id')).toBe(false);

  const fetchStub = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, json: async () => ({ entries: [] }) } as Response);
  try {
    render(
      <MemoryRouter initialEntries={['/vocabulary/entry/one']}>
        <Routes>
          <Route path="/vocabulary/entry/:id" element={<VocabularyEntryPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Archive vocabulary' })).not.toBeInTheDocument();
    expect(screen.getByText('Archived · Excluded from practice')).toBeInTheDocument();
    const restoreBtn = screen.getByRole('button', { name: 'Restore to My words' });
    fireEvent.click(restoreBtn);
    await waitFor(() => expect(fb.current.persistNow).toHaveBeenCalledTimes(1));
    expect(fb.current.persistNow.mock.calls[0][1]).toEqual(expect.objectContaining({ collections: ['vocabulary'] }));
    expect(fb.current.persistNow.mock.calls[0][0].vocabulary[0].tags).toEqual(['academic']);
    expect(fb.current.toast).toHaveBeenCalledWith('Restored to My words.');
  } finally {
    fetchStub.mockRestore();
  }
});

test('my words supports scope filters (Archived, Wrong words, Leech, Due), clickable stats, and Leech tooltip', async () => {
  fixture();
  const [, , three] = fb.current.state.vocabulary;
  three.tags = ['archived'];
  fb.current.state.vocabularyStates = [
    {
      id: 'one-state',
      entryId: 'one',
      senseId: 'sense',
      manualStatus: 'mastered',
      statusSource: 'manual',
      dimensions: { meaning: { successes: 0, failures: 0, partials: 0 }, listening: { successes: 0, failures: 0, partials: 0 }, spelling: { successes: 0, failures: 0, partials: 0 }, usage: { successes: 0, failures: 0, partials: 0 } },
      cards: { definition: { due: new Date('2020-01-01').toISOString(), stability: 1, difficulty: 5, elapsed_days: 0, scheduled_days: 1, reps: 1, lapses: 0, state: 2 } },
      wrong: { active: true, successesSinceFailure: 0, modes: { definition: { active: true } } },
      leech: { active: true, lapses: 5, detectedAt: '2026-10-10T00:00:00Z' },
      reviewCount: 5,
    } as unknown as VocabularyState,
    {
      id: 'two-state',
      entryId: 'two',
      senseId: 'sense',
      manualStatus: 'new',
      statusSource: 'automatic',
      dimensions: { meaning: { successes: 0, failures: 0, partials: 0 }, listening: { successes: 0, failures: 0, partials: 0 }, spelling: { successes: 0, failures: 0, partials: 0 }, usage: { successes: 0, failures: 0, partials: 0 } },
      cards: {},
      wrong: { active: false, successesSinceFailure: 0, modes: {} },
      reviewCount: 0,
    } as unknown as VocabularyState,
  ];
  fb.current.state.vocabularyReviews = [
    { id: 'r1', entryId: 'one', senseId: 'sense', mode: 'definition', result: 'success', response: 'one', occurredAt: '2026-10-01T00:00:00Z' } as unknown as VocabularyReview,
  ];

  const user = userEvent.setup();
  render(<MemoryRouter initialEntries={['/vocabulary/words']}><VocabularyWordsPage /><WordRouteControls /></MemoryRouter>);

  // Clickable stat tiles preserve <dl><div><dt><dd> structure and toggle filters
  const stats = document.querySelector('.vocabulary-stats') as HTMLElement;
  const dueStatBtn = within(stats).getByRole('button', { name: 'Due cards: 1' });
  expect(dueStatBtn.closest('dd')?.previousElementSibling?.textContent).toBe('Due cards');
  await user.click(dueStatBtn);
  expect(screen.getByLabelText('Words URL')).toHaveTextContent('scope=due');
  expect(screen.getByRole('link', { name: 'one' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'two' })).not.toBeInTheDocument();

  // Clicking Entries resets quick filter
  const entriesBtn = within(within(stats).getByText('Entries').parentElement!).getByRole('button');
  await user.click(entriesBtn);
  expect(screen.getByLabelText('Words URL')).not.toHaveTextContent('scope=');
  expect(screen.getByRole('link', { name: 'two' })).toBeInTheDocument();

  // Leech tooltip trigger and content
  const leechTrigger = screen.getByRole('button', { name: /Leech: repeatedly missed word/i });
  await user.click(leechTrigger);
  expect(await screen.findByText(/Repeatedly missed word — practise Distinction or Cloze to clear\./)).toBeInTheDocument();

  // Scope filter: Wrong words, Leech, Archived
  const scopeSelect = screen.getByRole('combobox', { name: 'Scope' });
  await user.click(scopeSelect);
  await user.click(screen.getByRole('option', { name: 'Wrong words' }));
  expect(screen.getByLabelText('Words URL')).toHaveTextContent('scope=wrong');
  expect(screen.getByRole('link', { name: 'one' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'two' })).not.toBeInTheDocument();

  await user.click(scopeSelect);
  await user.click(screen.getByRole('option', { name: 'Leech' }));
  expect(screen.getByLabelText('Words URL')).toHaveTextContent('scope=leech');
  expect(screen.getByRole('link', { name: 'one' })).toBeInTheDocument();

  await user.click(scopeSelect);
  await user.click(screen.getByRole('option', { name: 'Archived' }));
  expect(screen.getByLabelText('Words URL')).toHaveTextContent('scope=archived');
  expect(screen.getByRole('link', { name: 'three' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'one' })).not.toBeInTheDocument();
});

test('history persists source and page in URL search params across navigation', async () => {
  const row = { id: 'page-one', mode: 'dictation', submittedAt: '2026-10-20T12:00:00Z', summary: { total: 3, correct: 2, incorrect: 1 }, sourceSnapshot: { origin: 'manual' }, planId: 'manual-task' };
  fb.current.loadVocabularyHistoryPage = vi.fn().mockResolvedValue({ rows: [row], total: 21 });
  function HistoryUrl() {
    return <output aria-label="History URL">{useLocation().search}</output>;
  }
  render(
    <MemoryRouter initialEntries={['/vocabulary/history?source=manual&page=1']}>
      <VocabularyHistoryPage />
      <HistoryUrl />
    </MemoryRouter>,
  );
  await waitFor(() => expect(fb.current.loadVocabularyHistoryPage).toHaveBeenCalledWith({ source: 'manual', offset: 20, limit: 20 }));
  expect(screen.getByRole('combobox', { name: 'Session source' })).toHaveTextContent('User arranged');
  expect(await screen.findByText('Page 2 of 2 · 21 sessions')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('combobox', { name: 'Session source' }));
  fireEvent.click(screen.getByRole('option', { name: 'All sources' }));
  await waitFor(() => expect(fb.current.loadVocabularyHistoryPage).toHaveBeenLastCalledWith({ source: 'all', offset: 0, limit: 20 }));
  expect(screen.getByLabelText('History URL').textContent).toBe('');
});

test('navigating away within the 250ms search debounce does not snap back to the search route', async () => {
  fb.current.state.vocabulary = [{ id: 'v1', term: 'resilient', meaning: 'strong', senses: [], sources: [], tags: [] } as unknown as VocabularyEntry];
  const { Link: RouterLink } = await import('react-router-dom');
  function LocationProbe() {
    const loc = useLocation();
    return <output aria-label="Active location">{loc.pathname + loc.search}</output>;
  }
  render(
    <MemoryRouter initialEntries={['/vocabulary/words']}>
      <Routes>
        <Route
          path="/vocabulary/words"
          element={
            <>
              <RouterLink to="/today">Go today</RouterLink>
              <VocabularyWordsPage />
            </>
          }
        />
        <Route path="/today" element={<p>Today view</p>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Search vocabulary' }), { target: { value: 'res' } });
  fireEvent.click(screen.getByRole('link', { name: 'Go today' }));
  expect(await screen.findByText('Today view')).toBeInTheDocument();
  expect(screen.getByLabelText('Active location')).toHaveTextContent('/today');
  await new Promise(resolve => setTimeout(resolve, 300));
  expect(screen.getByLabelText('Active location')).toHaveTextContent('/today');
});
