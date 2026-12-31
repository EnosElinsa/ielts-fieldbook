import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { beforeEach, afterEach, expect, test, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { VocabularyGroupWordsPage } from "./VocabularyGroupWordsPage";
import { VocabularyEntryPage } from "./VocabularyEntryPage";
import { VocabularyPracticeResults } from "./VocabularyPracticeResults";
import { VocabularyNavigation } from "./VocabularyPages";
import { resetDictionaryCache } from "./DictionarySenses";
import { VOCABULARY_CATALOG } from "../../domain/vocabulary/catalog";
import { resolveVocabularyLearningContext } from "../../domain/vocabulary/context";
import { normalizeVocabularyPreferences } from "../../domain/vocabulary/preferences";
import { registerVocabularyTeaching, vocabularyTeaching } from '../../domain/vocabulary/runtimeData';
import { resetAccountIdentity, setAccountIdentity } from '../../storage/accountIdentity';
import {addVocabularyItem,getVocabularyReviewQueue} from '../../domain/vocabulary';
import { buildVocabularySessionCommit, createVocabularySession, updateVocabularySessionAnswer, type VocabularySessionRecord } from '../../domain/vocabulary/session';
import { freezeVocabularyPronunciation } from '../../domain/vocabulary/sensePronunciation';
import type { VocabularyDimension, VocabularyEntry, VocabularySense, VocabularyState, VocabularyStore } from '../../domain/vocabulary/types';
import type { CardInput } from 'ts-fsrs';
import type { VocabularyPracticeController } from './useVocabularyPracticeController';
import { modeLabel } from './practicePresentation';
import { cloneVocabularyCatalogData, ensureVocabularyTeachingRegistered, getDictionaryEntryData, getDictionaryIndexData, getVocabularyTeachingPayload } from '../../../tests/helpers/vocabDataCache';
ensureVocabularyTeachingRegistered();
type TestContextState = VocabularyStore & { settings: Record<string, unknown> };
type TestContextFb = {
  state: TestContextState;
  stateRef: { current: TestContextState };
  loadVocabularyCatalog: ReturnType<typeof vi.fn>;
  persistNow: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  openModal: ReturnType<typeof vi.fn>;
  vocabularyCatalogRevision?: number;
  setEditingVocabularyId?: ReturnType<typeof vi.fn>;
  setVocabularySeed?: ReturnType<typeof vi.fn>;
};
const mocks = vi.hoisted(() => ({
  fb: null as unknown as TestContextFb,
  player: { play: vi.fn(), stop: vi.fn() },
}));
vi.mock("../../context/FieldbookContext", () => ({
  useFieldbook: () => mocks.fb,
}));
vi.mock("./playback", () => ({ createVocabularyPlayback: () => mocks.player }));
vi.mock("../../domain/vocabulary/audioMedia", async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../domain/vocabulary/audioMedia')>()),
  getVocabularyMedia: vi.fn(async () => ({
    recordings: [
      {
        url: "https://example.test/core.ogg",
        title: "Core recording",
        accent: "us",
        status: "verified",
        availability: "http-audio",
        wordformConfirmed: true,
        sourceUrl: "https://example.test/recording",
        author: "Recording author",
        license: "CC-BY-4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
        changes: "No edits.",
      },
    ],
  })),
}));
const original = structuredClone(VOCABULARY_CATALOG);
const release = cloneVocabularyCatalogData();
beforeEach(() => {
  Object.assign(VOCABULARY_CATALOG, structuredClone(release));
  const state = {
    vocabulary: [],
    vocabularyStates: [],
    vocabularyReviews: [],
    vocabularyEvidence: [],
    vocabularyActivities: [],
    vocabularySessions: [],
    vocabularyImportBatches: [],
    wordbookEnrollments: [],
    wordbookProgress: [],
    settings: {},
  };
  mocks.fb = {
    state,
    stateRef: { current: state },
    loadVocabularyCatalog: vi.fn(async () => true),
    persistNow: vi.fn(),
    toast: vi.fn(),
    openModal: vi.fn(),
  };
  mocks.player.play.mockReset().mockResolvedValue({
    ok: true,
    source: "speech",
    accent: "uk",
    voice: "Test UK voice",
  });
  mocks.player.stop.mockReset();
  resetDictionaryCache();
  sessionStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => ({ entries: [] }) })),
  );
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  resetAccountIdentity();
  Object.assign(VOCABULARY_CATALOG, structuredClone(original));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function Location() {
  const location = useLocation();
  return (
    <output aria-label="Current route">
      {location.pathname + location.search}
    </output>
  );
}
function mount(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/vocabulary/wordbooks/:bookId/groups/:unitId/words"
          element={<VocabularyGroupWordsPage />}
        />
        <Route path="/vocabulary/entry/:id" element={<VocabularyEntryPage />} />
        <Route path="/vocabulary/review" element={<p>Practice setup</p>} />
      </Routes>
      <Location />
    </MemoryRouter>,
  );
}
const book = "ielts-vocabulary";
const requireReleaseEntry = (term: string): VocabularyEntry => {
  const found = release.entries.find((entry) => entry.term === term);
  if (!found) throw new Error(`Missing release entry: ${term}`);
  return { createdAt: '', updatedAt: '', ...structuredClone(found) };
};
const core = () => requireReleaseEntry("core");

test('the all-meanings link opens the dictionary with every meaning selected', async () => {
  const dictionary = getDictionaryEntryData('bound');
  const word = requireReleaseEntry('bound');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok:true, json:async()=>url.endsWith('index.json') ? { bound:'aa.json' } : dictionary })));
  mount(`/vocabulary/entry/${word.id}?meanings=all#vocabulary-dictionary`);
  const summary = await screen.findByText(/Other dictionary meanings \(\d+\)/);
  expect(summary.closest('details')).toHaveAttribute('open');
  expect(await screen.findByRole('button', { name:/^All meanings \(/ })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(summary);
  expect(summary.closest('details')).not.toHaveAttribute('open');
});

test('word details show progress only for the selected meaning and a compact route to other saved meanings', async () => {
  const raw = requireReleaseEntry('catastrophic');
  mocks.fb.state.vocabulary = [raw];
  mount(`/vocabulary/entry/${raw.id}`);
  const progress = await screen.findByRole('region', { name: 'Learning progress' });
  expect(progress.querySelectorAll('.vocabulary-mastery-sense')).toHaveLength(1);
  const saved = await screen.findByText(/Other saved meanings/);
  await userEvent.click(saved);
  const section = within(saved.closest('details')!);
  const other = raw.senses[0];
  expect(section.getByRole('link', { name: new RegExp(other.definition.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })).toHaveAttribute('href', expect.stringContaining(encodeURIComponent(other.id)));
  expect(section.queryByRole('heading', { name: /^adj$/i })).not.toBeInTheDocument();
  expect(within(progress).getByText('Adjust familiarity').closest('details')).not.toHaveAttribute('open');
});

test('plain dictionary provenance does not add a generic Meaning source panel', async () => {
  const raw = requireReleaseEntry('catastrophic');
  mocks.fb.state.vocabulary = [raw];
  mount(`/vocabulary/entry/${raw.id}`);
  await screen.findByRole('heading', { name: raw.term });
  expect(screen.queryByText('A dictionary meaning of this word.')).not.toBeInTheDocument();
});

test('personal notes on a saved additional dictionary meaning remain visible when the small catalogue omits that meaning',async()=>{
 const source=requireReleaseEntry('skill');
 const row=vocabularyTeaching.readiness.corrections.find(item=>item.entryId===source.id&&item.definition?.startsWith('In AI,'))!;
 expect(source.senses.some((sense)=>sense.id===row.senseId)).toBe(false);
 const personal: VocabularySense={...structuredClone(row.originalSense),id:row.originalSense?.id||row.senseId,pos:row.originalSense?.pos||'',definition:row.definition||'',example:row.example,distinctions:['Personal bibliography advice from a tutor.']};
 mocks.fb.state.vocabulary=[{...structuredClone(source),senses:[personal]}];
 const before=structuredClone(mocks.fb.state);
 mount(`/vocabulary/entry/${source.id}?senseId=${encodeURIComponent(row.senseId)}`);
 await userEvent.click(await screen.findByText('Meaning source',{exact:true}));
 expect(await screen.findByText('Your saved meaning and notes.')).toBeVisible();
 await userEvent.click(await screen.findByText('Your other learning notes',{exact:true}));
 expect(screen.getByText(personal.distinctions![0])).toBeVisible();
 expect(mocks.fb.state).toEqual(before);expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('next practice preserves the selected group meaning and return destination without recording evidence', async () => {
  const raw=core(),unitId='ielts-vocabulary-chapter-12-group-02';
  const origin=`/vocabulary/entry/${raw.id}?bookId=${book}&unitId=${unitId}&returnTo=%2Fvocabulary%3Fsearch%3Dcore`;
  const before=JSON.stringify(mocks.fb.state);
  mount(origin);
  const panel=await screen.findByRole('region',{name:'Next practice'});
  const link=within(panel).getByRole('link',{name:'Practise Meaning recall'});
  const next=new URL(link.getAttribute('href')!,'https://test.test');
  expect(next.searchParams.get('senseId')).toBe('editorial:core:fruit-centre');
  expect(next.searchParams.get('bookId')).toBe(book);
  expect(next.searchParams.get('unitId')).toBe(unitId);
  expect(next.searchParams.get('returnTo')).toBe(origin);
  expect(next.searchParams.get('mode')).toBe('definition');
  expect(panel).toHaveTextContent('No verified meaning retrieval for this meaning yet.');
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('next practice waits for teaching before displaying a recommendation',async()=>{
  let finish!:()=>void;
  mocks.fb.loadVocabularyCatalog.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve;}));
  mount(`/vocabulary/entry/${core().id}`);
  expect(screen.queryByRole('region',{name:'Next practice'})).not.toBeInTheDocument();
  await act(async()=>finish());
  expect(await screen.findByRole('region',{name:'Next practice'})).toBeInTheDocument();
});

test.each(['waiting','ready'])('the entry mode menu includes supported future-due modes when the recommendation is %s', async recommendation => {
  const raw=structuredClone(core()),unitId='ielts-vocabulary-chapter-12-group-02';
  const sense=resolveVocabularyLearningContext(raw,{bookId:book,unitId}).sense!;
  mocks.fb.state.vocabulary=[raw];
  const supported=[...new Set(getVocabularyReviewQueue(mocks.fb.state,{entryId:raw.id,senseId:sense.id,dueOnly:false}).map(card=>card.mode))];
  expect(supported).toContain('dictation');
  expect(supported).toContain('definition');
  mocks.fb.state.vocabularyStates=[{id:'scheduled',entryId:raw.id,senseId:sense.id,manualStatus:'new',reviewCount:0,updatedAt:'',dimensions:{} as VocabularyState['dimensions'],wrong:{active:false,successesSinceFailure:0,modes:{}},cards:Object.fromEntries(supported.map(mode=>[mode,{due:new Date(Date.now()+(recommendation==='ready'&&mode==='definition'?-86400000:86400000)).toISOString()}])) as VocabularyState['cards']}];
  const origin=`/vocabulary/entry/${raw.id}?bookId=${book}&unitId=${unitId}&senseId=${encodeURIComponent(sense.id)}&returnTo=%2Fvocabulary%2Fwords`;
  const before=structuredClone(mocks.fb.state);
  mount(origin);
  const panel=await screen.findByRole('region',{name:'Next practice'});
  if(recommendation==='waiting') expect(panel).toHaveTextContent('Your next review is scheduled');
  await userEvent.click(await screen.findByRole('button',{name:'Choose a mode'}));
  for(const mode of supported) expect(screen.getByRole('menuitem',{name:new RegExp(modeLabel(mode))})).toBeInTheDocument();
  await userEvent.click(screen.getByRole('menuitem',{name:/^Dictation/}));
  expect(await screen.findByText('Practice setup')).toBeInTheDocument();
  const route=new URL(screen.getByLabelText('Current route').textContent!,'https://test.test');
  expect(Object.fromEntries(route.searchParams)).toMatchObject({entryId:raw.id,senseId:sense.id,bookId:book,unitId,returnTo:origin,mode:'dictation',dueOnly:'false'});
  expect(mocks.fb.state).toEqual(before);
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('next practice saves only the explicitly requested dictionary meaning and opens its recommended mode',async()=>{
  linkedDictionary();mocks.fb.persistNow.mockResolvedValue(true);
  mount(`/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`);
  const panel=await screen.findByRole('region',{name:'Next practice'});
  await userEvent.click(within(panel).getByRole('button',{name:'Practise Meaning recall'}));
  expect(await screen.findByText('Practice setup')).toBeInTheDocument();
  const route=new URL(screen.getByLabelText('Current route').textContent!,'https://test.test');
  expect(route.searchParams.get('senseId')).toBe(linkedMeaning.id);
  expect(route.searchParams.get('mode')).toBe('definition');
  const draft=mocks.fb.persistNow.mock.calls[0][0];
  expect(draft.vocabulary).toHaveLength(1);
  expect(draft.vocabulary[0].senses).toHaveLength(1);
  expect(draft.vocabulary[0].senses[0].id).toBe(linkedMeaning.id);
  expect(draft.vocabularyEvidence).toEqual([]);
});

test('next practice becomes due while the details page stays open',async()=>{
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-10-17T10:00:00Z'));
    const due='2026-10-17T10:01:00.000Z',sense={id:'clock-sense',pos:'noun',definition:'A classroom term.',example:'We practise clockword in class.',source:'Personal note'};
    const entry: VocabularyEntry={id:'clock-entry',term:'clockword',category:'word',meaning:sense.definition,example:sense.example,senses:[sense],tags:[],sources:[],createdAt:'2026-10-01T00:00:00Z',updatedAt:'2026-10-01T00:00:00Z'};
    mocks.fb.state.vocabulary=[entry];
    mocks.fb.state.vocabularyStates=[{id:'clock-state',entryId:entry.id,senseId:sense.id,manualStatus:'new',updatedAt:'',dimensions:{} as VocabularyState['dimensions'],cards:Object.fromEntries(['dictation','definition','cloze','production'].map(mode=>[mode,{due}])) as VocabularyState['cards'],wrong:{active:false,successesSinceFailure:0,modes:{}},reviewCount:0}];
    await act(async()=>{mount('/vocabulary/entry/'+entry.id+'?senseId='+sense.id);});
    expect(screen.getByRole('region',{name:'Next practice'})).toHaveTextContent('Your next review is scheduled for');
    await act(async()=>{vi.advanceTimersByTime(60050);});
    expect(screen.getByRole('region',{name:'Next practice'})).toHaveTextContent('This exercise is due for this meaning.');
    expect(screen.getByRole('link',{name:'Practise Meaning recall'})).toBeInTheDocument();
    expect(mocks.fb.persistNow).not.toHaveBeenCalled();
  } finally {vi.useRealTimers();}
});

test('next practice updates a new-skill suggestion when a different mode becomes due',async()=>{
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-10-17T10:00:00Z'));
    const due='2026-10-17T10:01:00.000Z',sense={id:'clock-sense',pos:'noun',definition:'A classroom term.',example:'We practise clockword in class.',source:'Personal note'};
    const entry: VocabularyEntry={id:'clock-entry',term:'clockword',category:'word',meaning:sense.definition,example:sense.example,senses:[sense],tags:[],sources:[],createdAt:'2026-10-01T00:00:00Z',updatedAt:'2026-10-01T00:00:00Z'};
    mocks.fb.state.vocabulary=[entry];
    mocks.fb.state.vocabularyStates=[{id:'clock-state',entryId:entry.id,senseId:sense.id,manualStatus:'new',updatedAt:'',dimensions:{} as VocabularyState['dimensions'],cards:{definition:{due} as unknown as CardInput},wrong:{active:false,successesSinceFailure:0,modes:{}},reviewCount:0}];
    mocks.fb.state.vocabularyEvidence=[{entryId:entry.id,senseId:sense.id,dimension:'meaning',mode:'definition',result:'success',verification:'objective',occurredAt:'2026-10-15T10:00:00Z',sourceType:'personal',sourceId:'clock-lesson'}];
    await act(async()=>{mount('/vocabulary/entry/'+entry.id+'?senseId='+sense.id);});
    expect(screen.getByRole('link',{name:'Practise Dictation'})).toBeInTheDocument();
    await act(async()=>{vi.advanceTimersByTime(60050);});
    expect(screen.getByRole('region',{name:'Next practice'})).toHaveTextContent('This exercise is due for this meaning.');
    expect(screen.getByRole('link',{name:'Practise Meaning recall'})).toBeInTheDocument();
    expect(mocks.fb.persistNow).not.toHaveBeenCalled();
  } finally {vi.useRealTimers();}
});

function progressMeaning(days:number,first='2026-10-10T10:00:00Z') {
  const sense={id:'progress-sense',pos:'noun',definition:'A classroom term.',example:'We practise progressword in class.',source:'Personal note'};
  const entry: VocabularyEntry={id:'progress-entry',term:'progressword',category:'word',meaning:sense.definition,example:sense.example,senses:[sense],tags:[],sources:[],createdAt:first,updatedAt:first};
  mocks.fb.state.vocabulary=[entry];
  mocks.fb.state.vocabularyEvidence=[];
  for(let day=0;day<days;day++)for(const dimension of ['meaning','listening','spelling','usage'] as VocabularyDimension[])mocks.fb.state.vocabularyEvidence.push({
    id:dimension+day,entryId:entry.id,senseId:sense.id,dimension,mode:dimension==='meaning'?'definition':dimension==='usage'?'cloze':'dictation',result:'success',verification:'objective',
    occurredAt:new Date(Date.parse(first)+day*86400000).toISOString(),sourceType:'personal',sourceId:'progress-lesson',
  });
  return '/vocabulary/entry/'+entry.id+'?senseId='+sense.id;
}
test('same-day progress updates from a spacing wait to a real next practice while the page remains open',async()=>{
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-10-17T09:59:00Z'));
    const path=progressMeaning(1,'2026-10-16T10:00:00Z');
    await act(async()=>{mount(path);});
    const panel=screen.getByRole('region',{name:'Next practice'});
    expect(panel).toHaveTextContent('Your next spaced practice is available from');
    expect(within(panel).queryByRole('link')).not.toBeInTheDocument();
    await act(async()=>{vi.advanceTimersByTime(60050);});
    expect(panel).toHaveTextContent('another spaced success towards Familiar');
    expect(within(panel).getByRole('link',{name:'Practise Meaning recall'})).toBeInTheDocument();
    expect(mocks.fb.persistNow).not.toHaveBeenCalled();
  } finally {vi.useRealTimers();}
});
test('familiar progress advances foundation mastery and retains optional usage for the same meaning',async()=>{
  const path=progressMeaning(3);
  const before=structuredClone(mocks.fb.state);
  mount(path);
  const panel=await screen.findByRole('region',{name:'Next practice'});
  expect(panel).toHaveTextContent('another spaced success towards Mastered');
  expect(panel).not.toHaveTextContent('Mastered needs two assessed production successes');
  expect(within(panel).getByRole('link',{name:'Practise Meaning recall'})).toBeInTheDocument();
  expect(screen.getByText(/Familiar: 3 spaced successes in meaning, listening and spelling/)).toHaveTextContent('Mastered: 5 in each');
  expect(screen.getByText(/Usage is tracked separately/)).toBeInTheDocument();
  const route=new URL(within(panel).getByRole('link',{name:'Use in context'}).getAttribute('href')!,'https://test.test');
  expect(route.searchParams.get('senseId')).toBe('progress-sense');expect(route.searchParams.get('mode')).toBe('production');
  expect(mocks.fb.state).toEqual(before);expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

const linkedMeaning = { id: 'dictionary:linked-meaning', pos: 'noun', definition: 'Evidence in favour of a proposal.', example: 'There is support for this proposal.', source: 'English Wiktionary' };
function linkedDictionary(delay?: Promise<void>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!url.endsWith('index.json')) await delay;
    return { ok: true, json: async () => url.endsWith('index.json') ? { core: 'aa.json' } : { senses: [linkedMeaning] } };
  }));
}
function ChangeEntry({ to }: { to: string }) {
  const navigate = useNavigate();
  return <button onClick={() => navigate(to)}>Change entry</button>;
}

test('an unsaved dictionary deep link resolves after lookup without saving or learning evidence', async () => {
  let finish!: () => void;
  linkedDictionary(new Promise(resolve => { finish = resolve; }));
  const before = JSON.stringify(mocks.fb.state);
  const view = mount(`/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`);
  expect(screen.queryByText('Definition not available yet')).not.toBeInTheDocument();
  await act(async () => finish());
  await waitFor(() => expect(view.container.querySelector('.vocabulary-primary-meaning')).toHaveTextContent(linkedMeaning.definition));
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('practising a linked dictionary meaning saves only that sense before navigating', async () => {
  linkedDictionary();
  mocks.fb.persistNow.mockResolvedValue(true);
  const view = mount(`/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`);
  await waitFor(() => expect(view.container.querySelector('.vocabulary-primary-meaning')).toHaveTextContent(linkedMeaning.definition));
  await userEvent.click(screen.getByRole('button', { name: 'Practise this word' }));
  const draft = mocks.fb.persistNow.mock.calls[0][0] as TestContextState;
  expect(draft.vocabulary[0].senses.map((sense) => sense.id)).toEqual([linkedMeaning.id]);
  expect(draft.vocabularyEvidence).toEqual([]);
  expect(draft.vocabularyReviews).toEqual([]);
  await waitFor(() => {
    const route = new URL(screen.getByLabelText('Current route').textContent!, 'https://example.test');
    expect(route.pathname).toBe('/vocabulary/review');
    expect(route.searchParams.get('senseId')).toBe(linkedMeaning.id);
  });
});

test('a failed linked-meaning save stays on the detail page and can be retried', async () => {
  linkedDictionary();
  mocks.fb.persistNow.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const path = `/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`;
  const view = mount(path);
  await waitFor(() => expect(view.container.querySelector('.vocabulary-primary-meaning')).toHaveTextContent(linkedMeaning.definition));
  await userEvent.click(screen.getByRole('button', { name: 'Practise this word' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('This sense could not be saved. Try again.');
  expect(screen.getByLabelText('Current route')).toHaveTextContent(path);
  expect(mocks.fb.state.vocabulary).toEqual([]);
  await userEvent.click(screen.getByRole('button', { name: 'Practise this word' }));
  expect(screen.getByLabelText('Current route')).toHaveTextContent('/vocabulary/review?');
});

test('saved edits to a dictionary deep link win over fetched dictionary content', async () => {
  linkedDictionary();
  mocks.fb.state.vocabulary = [{ ...core(), senses: [{ ...linkedMeaning, definition: 'My own meaning.' }] }];
  const view = mount(`/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(view.container.querySelector('.vocabulary-primary-meaning')).toHaveTextContent('My own meaning.');
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('a dictionary deep link never borrows a different entry’s loaded meanings', async () => {
  linkedDictionary();
  const next = requireReleaseEntry('support');
  const view = render(<MemoryRouter initialEntries={[`/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`]}>
    <ChangeEntry to={`/vocabulary/entry/${next.id}?senseId=${linkedMeaning.id}`} />
    <Routes><Route path="/vocabulary/entry/:id" element={<VocabularyEntryPage />} /></Routes>
  </MemoryRouter>);
  await waitFor(() => expect(view.container.querySelector('.vocabulary-primary-meaning')).toHaveTextContent(linkedMeaning.definition));
  await userEvent.click(screen.getByRole('button', { name: 'Change entry' }));
  expect(view.container.querySelector('.vocabulary-primary-meaning')).toBeNull();
  await waitFor(() => expect(screen.getByText('This dictionary meaning could not be found.')).toBeInTheDocument());
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('unknown explicit meanings show an honest missing state after dictionary lookup', async () => {
  linkedDictionary();
  mount(`/vocabulary/entry/${core().id}?senseId=unknown-meaning`);
  expect(await screen.findByText('This dictionary meaning could not be found.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Practise this word/ })).not.toBeInTheDocument();
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('a failed explicit dictionary lookup offers a retry that resolves the same meaning', async () => {
  let available = false;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: url.endsWith('index.json') || available,
    json: async () => url.endsWith('index.json') ? { core: 'aa.json' } : { senses: [linkedMeaning] } })));
  const view = mount(`/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`);
  expect(await screen.findByText('This dictionary meaning could not be loaded.')).toBeInTheDocument();
  available = true;
  await userEvent.click(screen.getByRole('button', { name: 'Retry meaning' }));
  await waitFor(() => expect(view.container.querySelector('.vocabulary-primary-meaning')).toHaveTextContent(linkedMeaning.definition));
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('a dictionary response arriving after changing entries cannot replace the new selection', async () => {
  let finish!: () => void;
  linkedDictionary(new Promise(resolve => { finish = resolve; }));
  const next = requireReleaseEntry('support');
  const view = render(<MemoryRouter initialEntries={[`/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`]}>
    <ChangeEntry to={`/vocabulary/entry/${next.id}?senseId=${linkedMeaning.id}`} />
    <Routes><Route path="/vocabulary/entry/:id" element={<VocabularyEntryPage />} /></Routes>
  </MemoryRouter>);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  await userEvent.click(screen.getByRole('button', { name: 'Change entry' }));
  await act(async () => finish());
  expect(view.container.querySelector('.vocabulary-primary-meaning')).toBeNull();
  expect(await screen.findByText('This dictionary meaning could not be found.')).toBeInTheDocument();
});

test('a linked-meaning save completing after navigation cannot reopen the old practice', async () => {
  linkedDictionary();
  let finish!: (value: boolean) => void;
  mocks.fb.persistNow.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const next = requireReleaseEntry('support');
  const view = render(<MemoryRouter initialEntries={[`/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`]}>
    <ChangeEntry to={`/vocabulary/entry/${next.id}`} />
    <Routes><Route path="/vocabulary/entry/:id" element={<VocabularyEntryPage />} /></Routes><Location />
  </MemoryRouter>);
  await waitFor(() => expect(view.container.querySelector('.vocabulary-primary-meaning')).toHaveTextContent(linkedMeaning.definition));
  await userEvent.click(screen.getByRole('button', { name: 'Practise this word' }));
  await userEvent.click(screen.getByRole('button', { name: 'Change entry' }));
  await act(async () => finish(true));
  expect(screen.getByLabelText('Current route')).toHaveTextContent(`/vocabulary/entry/${next.id}`);
});

test('switching accounts during a linked-meaning save does not navigate the new account', async () => {
  setAccountIdentity('owner-a');
  linkedDictionary();
  let finish!: (value: boolean) => void;
  mocks.fb.persistNow.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const path = `/vocabulary/entry/${core().id}?senseId=${linkedMeaning.id}`;
  const view = mount(path);
  await waitFor(() => expect(view.container.querySelector('.vocabulary-primary-meaning')).toHaveTextContent(linkedMeaning.definition));
  await userEvent.click(screen.getByRole('button', { name: 'Practise this word' }));
  setAccountIdentity('owner-b');
  await act(async () => finish(true));
  expect(screen.getByLabelText('Current route')).toHaveTextContent(path);
});

test('a saved meaning refreshes after scoped teaching arrives without replacing personal edits', async () => {
  const sense: VocabularySense = { id: 'late-source', definition: 'A source meaning.', example: 'The original example.', pos: 'noun', source: 'English Wiktionary' };
  const entry: VocabularyEntry = { ...core(), id: 'vocab:late-teaching', term: 'lateword', senses: [sense] };
  VOCABULARY_CATALOG.entries = [...VOCABULARY_CATALOG.entries, entry];
  mocks.fb.state.vocabulary = [entry];
  let finish!: (value: boolean) => void;
  mocks.fb.loadVocabularyCatalog = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const corrections = vocabularyTeaching.readiness.corrections;
  const view = mount(`/vocabulary/entry/${entry.id}?senseId=${sense.id}`);
  try {
    expect(screen.getByText(sense.example)).toBeInTheDocument();
    await act(async () => {
      registerVocabularyTeaching({ ...vocabularyTeaching, readiness: { ...vocabularyTeaching.readiness, corrections: [
        { entryId: entry.id, senseId: sense.id, originalSense: sense, definition: sense.definition, example: 'The reviewed example.' },
      ] } });
      mocks.fb.vocabularyCatalogRevision = 1;
      finish(true);
    });
    expect(await screen.findByText('The reviewed example.')).toBeInTheDocument();
    expect(mocks.fb.state.vocabulary[0]).toBe(entry);
    mocks.fb.state.vocabulary = [{ ...entry, senses: [{ ...sense, example: 'My own example.' }] }];
    view.rerender(<MemoryRouter initialEntries={[`/vocabulary/entry/${entry.id}?senseId=${sense.id}`]}><Routes><Route path="/vocabulary/entry/:id" element={<VocabularyEntryPage />} /></Routes></MemoryRouter>);
    expect(screen.getByText('My own example.')).toBeInTheDocument();
  } finally {
    vocabularyTeaching.readiness.corrections = corrections;
    registerVocabularyTeaching(vocabularyTeaching);
  }
});

test('a saved spelling-error reference explains the correct form without a main or secondary practice link', () => {
  const entry = requireReleaseEntry('effect');
  const reference = getDictionaryEntryData('effect').senses.find((sense) => sense.id === 'kaikki:fe6c98c80e453fd028');
  if (!reference) throw new Error('Missing reference sense for effect');
  mocks.fb.state.vocabulary = [{ ...entry, senses: [reference] }];
  mount(`/vocabulary/entry/${entry.id}?senseId=${encodeURIComponent(reference.id)}`);
  expect(screen.getByText('A recorded spelling error for affect when the intended meaning is influence.')).toBeInTheDocument();
  expect(screen.getByText(/Spelling reference · Choose a valid meaning/)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Practise this word/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Practise this sense/ })).not.toBeInTheDocument();
});

test('an explicitly selected river meaning displays its diagram and learning notes in word details', async () => {
  const bank = requireReleaseEntry('bank');
  const river = getDictionaryEntryData('bank').senses.find((sense) => sense.id === 'kaikki:c130710755a265600e');
  if (!river) throw new Error('Missing river sense for bank');
  mocks.fb.state.vocabulary = [{ ...bank, senses: [river, ...bank.senses] }];
  mount(`/vocabulary/entry/${bank.id}?senseId=${encodeURIComponent(river.id)}`);
  expect(screen.getByText((_, node) => node?.matches('blockquote') === true && node.textContent === 'We sat on the bank of the river and watched the boats.')).toBeInTheDocument();
  expect(await screen.findByRole('img', { name: 'bank: Land beside a flowing river' })).toBeInTheDocument();
});

test('pea details show the food meaning with the same illustration as its learning card', () => {
  const pea = requireReleaseEntry('pea');
  mount(`/vocabulary/entry/${pea.id}?bookId=${book}&unitId=ielts-vocabulary-chapter-12-group-02`);
  expect(screen.getByText((_, node) => node?.matches('blockquote') === true && node.textContent === 'A single pea rolled out of the pod and fell onto the kitchen floor.')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'pea: Green peas in an open pod' })).toBeInTheDocument();
  expect(screen.getByText('Meaning source')).toBeInTheDocument();
  expect(screen.queryByText('Theme learning meaning')).not.toBeInTheDocument();
});

test('an explicit plant meaning keeps its identity and offers a direct route to the group meaning', async () => {
  const pea = requireReleaseEntry('pea');
  const origin = '/vocabulary/history?bookId=ielts-vocabulary';
  mount(`/vocabulary/entry/${pea.id}?bookId=${book}&unitId=ielts-vocabulary-chapter-12-group-02&senseId=${pea.senses[0].id}&returnTo=${encodeURIComponent(origin)}`);
  expect(screen.getByText((_, node) => node?.matches('blockquote') === true && node.textContent === 'The pea plant climbed the garden support.')).toBeInTheDocument();
  expect(screen.queryByText('Your selected meaning')).not.toBeInTheDocument();
  expect(screen.queryByRole('img', { name: /Green peas/ })).not.toBeInTheDocument();
  const target = screen.getByRole('link', { name: 'View wordbook meaning' });
  expect(screen.queryByText('The small edible seed of the pea plant.')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /^Meaning$/ })).toBeInTheDocument();
  expect(new URL(target.getAttribute('href')!, 'https://test.test').searchParams.get('returnTo')).toBe(origin);
  await userEvent.setup().click(target);
  expect(screen.getByText('The small edible seed of the pea plant.')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: /Green peas/ })).toBeInTheDocument();
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('the alternate travel teaching meaning opens as the single displayed meaning', async () => {
  const flight = requireReleaseEntry('flight');
  const unitId = 'ielts-vocabulary-chapter-14-group-01';
  mocks.fb.state.vocabulary = [structuredClone(flight)];
  mount(`/vocabulary/entry/${flight.id}?bookId=${book}&unitId=${unitId}&senseId=${flight.senses[0].id}`);
  await userEvent.click(screen.getByRole('link', { name: 'View wordbook meaning' }));
  expect(screen.getByText('A journey made by an aircraft.')).toBeVisible();
  expect(screen.getByText(/^Other saved meanings/).closest('details')).not.toHaveAttribute('open');
});

test.each([
  ['carriage', 'A quiet carriage at the rear of the train is reserved for passengers who want to read.'],
  ['cycle', 'Most of my classmates cycle to university along the canal.'],
  ['crew', 'The crew checked the aircraft before departure.'],
  ['captain', 'The captain welcomed passengers aboard the ferry.'],
  ['steward', 'Before the ferry sailed, the chief steward checked the food supplies for the crossing.'],
])('a legacy card link for %s shows the current wordbook example', (term, example) => {
  const entry = requireReleaseEntry(term);
  const unitId = 'ielts-vocabulary-chapter-14-group-01';
  const origin = `/vocabulary/wordbooks/${book}/groups/${unitId}/learn`;
  const params = new URLSearchParams({ bookId:book, unitId, senseId:entry.senses[0].id, returnTo:origin });
  mount(`/vocabulary/entry/${entry.id}?${params}`);
  expect(screen.getByText((_, node) => node?.matches('blockquote') === true && node.textContent === example)).toBeVisible();
  expect(screen.queryByRole('link', {name:'View wordbook meaning'})).not.toBeInTheDocument();
});

test('a reused dictionary example displays its exact licensed source revision', async () => {
  const entry = requireReleaseEntry('side');
  const index = getDictionaryIndexData();
  const dictionary = getDictionaryEntryData('side');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok:true, json:async()=>url.endsWith('index.json') ? { side:index.side } : dictionary })));
  mount(`/vocabulary/entry/${entry.id}?senseId=kaikki%3A4e03af1813c1385cb3&exactMeaning=true`);
  expect(await screen.findByText((_, node) => node?.matches('blockquote') === true && node.textContent === 'I generally sleep on my side.')).toBeVisible();
  const credits = screen.getByText('Sources & licenses').closest('details')!;
  await userEvent.click(within(credits).getByText('Sources & licenses'));
  const example = within(credits).getByText('English Wiktionary example').closest('li')!;
  expect(within(example).getByText('English Wiktionary contributors')).toBeVisible();
  expect(within(example).getByRole('link', { name: 'CC-BY-SA-4.0' })).toBeVisible();
  expect(within(example).getByRole('link', { name: 'Example source revision' })).toHaveAttribute(
    'href', 'https://en.wiktionary.org/w/index.php?title=side&oldid=95717590',
  );
});

test('identical grid definitions are shown once without changing the selected sense identity', () => {
  const grid = requireReleaseEntry('grid');
  const member = release.memberships.find((row) => row.entryId === grid.id && row.bookId === book);
  if (!member) throw new Error('Missing grid membership');
  const group = resolveVocabularyLearningContext(grid, member).sense!;
  const selected = { ...group, id: 'personal-grid-sense', source: 'Personal note' };
  mocks.fb.state.vocabulary = [{ ...grid, senses: [selected] }];
  mount(`/vocabulary/entry/${grid.id}?bookId=${member.bookId}&unitId=${member.unitId}&senseId=${selected.id}`);
  expect(screen.getAllByText(group.definition)).toHaveLength(1);
  expect(screen.queryByText('Group meaning', {selector:'summary'})).not.toBeInTheDocument();
  expect(screen.getByRole('link',{name:'Practise this word'})).toHaveAttribute('href',expect.stringContaining('senseId=personal-grid-sense'));
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('an empty personal example can show a separate public learning example for exactly the same meaning', () => {
  const pea = requireReleaseEntry('pea');
  pea.senses[0].source = 'Personal note';
  pea.senses[0].register = 'My garden vocabulary.';
  mocks.fb.state.vocabulary = [pea];
  const before = JSON.stringify(mocks.fb.state);
  mount(`/vocabulary/entry/${pea.id}?bookId=${book}&unitId=ielts-vocabulary-chapter-12-group-02`);
  const primary = document.querySelector('.vocabulary-primary-meaning')!;
  expect(within(primary as HTMLElement).getByText('Learning example')).toBeInTheDocument();
  expect(within(primary as HTMLElement).getByText((_, node) => node?.matches('blockquote') === true && node.textContent === 'The pea plant climbed the garden support.')).toBeInTheDocument();
  expect(within(screen.getByText('Sources & licenses').closest('details')!).getByText('Fieldbook core content review')).toBeInTheDocument();
  expect(screen.getByText('My garden vocabulary.')).toBeInTheDocument();
  expect(screen.queryByText('Example not available yet')).not.toBeInTheDocument();
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('a personal changed meaning never borrows an example from a different meaning', () => {
  const pea = requireReleaseEntry('pea');
  pea.senses[0] = { ...pea.senses[0], definition: 'My nickname for a tiny room.', source: 'Personal note', example: '' };
  mocks.fb.state.vocabulary = [pea];
  mount(`/vocabulary/entry/${pea.id}?bookId=${book}&unitId=ielts-vocabulary-chapter-12-group-02`);
  const primary = document.querySelector('.vocabulary-primary-meaning')!;
  expect(within(primary as HTMLElement).queryByRole('blockquote')).not.toBeInTheDocument();
  expect(within(primary as HTMLElement).queryByText(/soup|garden support/)).not.toBeInTheDocument();
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
});

test('public dictionary snapshots are not presented as personal original notes', () => {
  const raw = requireReleaseEntry('supplement');
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-12-group-03`);
  expect(screen.getByText((_, node) => node?.matches('blockquote') === true && node.textContent === 'A vitamin supplement can help address a diagnosed deficiency.')).toBeInTheDocument();
  expect(screen.queryByText('Original notes')).not.toBeInTheDocument();
  expect(screen.queryByText(/Thesaurus:adjunct/)).not.toBeInTheDocument();
});

test('an unselected original dictionary sense is kept in the dictionary rather than added to learning progress', async () => {
  const raw = requireReleaseEntry('field work');
  const dictionary=getDictionaryEntryData('field work');
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>({ok:true,json:async()=>url.endsWith('index.json')?{'field work':'aa.json'}:dictionary})));
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-listening-vocabulary&unitId=ielts-listening-vocabulary-chapter-03-group-04`);
  await screen.findByText('A temporary fortification in the field');
  const originalSense=screen.getByText('A temporary fortification in the field');
  expect(originalSense.closest('.vocabulary-dictionary')).not.toBeNull();
  expect(screen.queryByText(/Other learning meanings/)).not.toBeInTheDocument();
  expect(screen.getAllByRole('heading',{name:'Progress for this meaning'})).toHaveLength(1);
});

test('legacy notes absent from every stored sense remain available without dictionary markup', () => {
  const raw=structuredClone(core());
  raw.meaning='My [[geology]] meaning.';
  raw.example='We examined the [[core]] from the borehole.';
  mocks.fb.state.vocabulary=[raw];
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-01-group-01`);
  expect(screen.getByText('Original notes')).toBeInTheDocument();
  expect(screen.getByText('My geology meaning.')).toBeInTheDocument();
  const example = screen.getByText('Original notes').parentElement!.querySelector('blockquote')!;
  expect(example.textContent).toBe('We examined the core from the borehole.');
  expect(example.querySelector('mark')?.textContent).toBe('core');
});
test('word detail preserves exact exam occurrences and links to the original source', async () => {
  const raw = structuredClone(core());
  raw.sources = [{ type: 'reading', id: 'part-one', senseId: raw.senses[0].id, context: 'The core of the argument.', exam: { sectionId: 'part-one', paragraphId: 'A', blockId: 'passage:p:A', quote: 'core', start: 4, end: 8 } }];
  mocks.fb.state.vocabulary = [raw];
  mount(`/vocabulary/entry/${raw.id}`);
  await screen.findByRole('region', { name: 'Exam sources' });
  expect(screen.getByRole('link', { name: 'Original source' })).toHaveAttribute('href', expect.stringContaining('/reading/source/part-one?paragraph=A&block=passage%3Ap%3AA&quote=core'));
});
test("group browsing works before enrollment, deduplicates source order, includes archived, and play creates no learning writes", async () => {
  const raw = core();
  mocks.fb.state.vocabulary = [{ ...structuredClone(raw), tags: ["archived"] }];
  const before = JSON.stringify(mocks.fb.state);
  mount(`/vocabulary/wordbooks/${book}/groups/ielts-vocabulary-chapter-01-group-01/words`);
  await screen.findByRole("heading", { name: "Group 1 words" });
  expect(
    screen.getByText("55 unique words · Original source order"),
  ).toBeInTheDocument();
  const rows = screen.getAllByRole("row");
  expect(rows).toHaveLength(51);
  expect(rows[1]).toHaveTextContent("1");
  expect(
    within(rows.find((row) => row.textContent?.includes("core"))!).getByText(
      "Archived",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: /Start assessment/ }),
  ).toHaveAttribute(
    "href",
    `/vocabulary/study?bookId=${encodeURIComponent(book)}&unitId=ielts-vocabulary-chapter-01-group-01&dueOnly=false`,
  );
  await userEvent
    .setup()
    .click(screen.getAllByRole("button", { name: /Play UK pronunciation/ })[0]);
  expect(mocks.player.play).toHaveBeenCalledOnce();
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});
test("235-group search and 50 pagination preserve original indexes and full study selection", async () => {
  mount("/vocabulary/wordbooks/ielts-listening-vocabulary/groups/ielts-listening-vocabulary-chapter-03-group-12/words?page=4");
  await screen.findByRole("heading", { name: "Group 12 words" });
  expect(screen.getByText("201–235 of 235 · 50 per page")).toBeInTheDocument();
  const first = screen.getAllByRole("row")[1];
  expect(within(first).getByText("201")).toBeInTheDocument();
  const term = first.querySelector("a")!.textContent!;
  await userEvent
    .setup()
    .type(screen.getByRole("textbox", { name: "Search group words" }), term);
  await waitFor(() => {
    expect(screen.getByLabelText("Current route")).toHaveTextContent("search=");
    expect(screen.getByLabelText("Current route")).not.toHaveTextContent(
      "page=4",
    );
  });
  expect(
    screen.getByRole("link", { name: /Start assessment/ }),
  ).toHaveAttribute(
    "href",
    "/vocabulary/study?bookId=ielts-listening-vocabulary&unitId=ielts-listening-vocabulary-chapter-03-group-12&dueOnly=false",
  );
  expect(
    screen.getAllByRole("row").some((row) => row.textContent?.includes("201")),
  ).toBe(true);
});
test("navigating away from VocabularyGroupWordsPage within the 250ms search debounce stays on the destination route", async () => {
  mount("/vocabulary/wordbooks/ielts-listening-vocabulary/groups/ielts-listening-vocabulary-chapter-03-group-12/words");
  await screen.findByRole("heading", { name: "Group 12 words" });
  fireEvent.change(screen.getByRole("textbox", { name: "Search group words" }), {
    target: { value: "res" },
  });
  fireEvent.click(screen.getByRole("link", { name: "Overview" }));
  await waitFor(() =>
    expect(screen.getByLabelText("Current route")).toHaveTextContent(/^\/vocabulary$/),
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(screen.getByLabelText("Current route")).toHaveTextContent(/^\/vocabulary$/);
});
test("detail uses distinct confirmed core group content, one bottom credits collection, and the exact origin drill", async () => {
  const raw = core();
  const resolved = resolveVocabularyLearningContext(raw, {
    bookId: book,
    unitId: "ielts-vocabulary-chapter-12-group-02",
  });
  const origin = `/vocabulary/entry/${raw.id}?bookId=${encodeURIComponent(book)}&unitId=ielts-vocabulary-chapter-12-group-02&returnTo=${encodeURIComponent(`/vocabulary/wordbooks/${book}/groups/ielts-vocabulary-chapter-12-group-02/words?search=core&page=0`)}`;
  mount(origin);
  expect(
    screen.getByRole("heading", { name: "Meaning" }),
  ).toBeInTheDocument();
  expect(screen.getByText(resolved.sense!.definition)).toBeInTheDocument();
  const practice = new URL(
    screen
      .getByRole("link", { name: /Practise this word/ })
      .getAttribute("href")!,
    "https://test.test",
  );
  expect(practice.searchParams.get("senseId")).toBe(
    "editorial:core:fruit-centre",
  );
  expect(practice.searchParams.get("unitId")).toBe("ielts-vocabulary-chapter-12-group-02");
  expect(practice.searchParams.get("returnTo")).toBe(origin);
  expect(screen.getByRole("link", { name: "Image credits" })).toHaveAttribute(
    "href",
    "#vocabulary-sources",
  );
  expect(screen.getByAltText(/apple|fruit/i)).toBeInTheDocument();
  await screen.findByText("Recording author");
  expect(screen.getAllByText("Sources & licenses")).toHaveLength(1);
  expect(
    screen.getByText("Sources & licenses").closest("details"),
  ).not.toHaveAttribute("open");
  expect(
    screen.getByText(/Other dictionary meanings/).closest("details"),
  ).not.toHaveAttribute("open");
  expect(screen.queryByText(/Other learning meanings/)).not.toBeInTheDocument();
  expect(screen.queryByText("Sense 1")).not.toBeInTheDocument();
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});
test("common-list group has an explicit learning syllabus without claiming source confirmation", async () => {
  const raw = requireReleaseEntry("cashier");
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-listening-vocabulary&unitId=ielts-listening-vocabulary-chapter-01-group-02`);
  await screen.findByText("Meaning source");
  expect(
    screen.getByRole("heading", { name: "Meaning" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByText("Meaning in this listening passage"),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});
test("detail back preserves list filters and focus across real route navigation", async () => {
  const view = mount(
    `/vocabulary/wordbooks/${book}/groups/ielts-vocabulary-chapter-12-group-02/words?search=core`,
  );
  await screen.findByRole("heading", { name: "Group 2 words" });
  const coreLink = screen.getByRole("link", { name: "core" });
  await userEvent.setup().click(coreLink);
  expect(screen.getByRole("heading", { name: "core" })).toBeInTheDocument();
  await userEvent
    .setup()
    .click(screen.getByRole("link", { name: "Back to group words" }));
  await screen.findByRole("heading", { name: "Group 2 words" });
  await waitFor(() =>
    expect(screen.getByRole("link", { name: "core" })).toHaveFocus(),
  );
  expect(
    screen.getByRole("textbox", { name: "Search group words" }),
  ).toHaveValue("core");
  view.unmount();
});
test("browse distinguishes load error, retry and invalid group", async () => {
  mocks.fb.loadVocabularyCatalog.mockRejectedValueOnce(new Error("offline"));
  mount(`/vocabulary/wordbooks/${book}/groups/missing/words`);
  expect(screen.getByText("Loading group words…")).toHaveAttribute(
    "role",
    "status",
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not be loaded",
  );
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Retry group" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "group is unavailable",
  );
});
function resultsFixture(mode = "dictation") {
  const raw = core();
  const row = {
    cardId: "core-card",
    entryId: raw.id,
    senseId: raw.senses[0].id,
    term: "core",
    response: "cor",
    expectedAnswer: "core",
    result: "failure",
    definition: "An old definition.",
    example: "Old example.",
  };
  return {
    id: "old-session",
    mode,
    status: "submitted",
    startedAt: "2025-01-01",
    submittedAt: "2025-01-01",
    preferences: normalizeVocabularyPreferences({}),
    filter: { bookId: book, unitId: "ielts-vocabulary-chapter-12-group-02" },
    selection: { kind: "unit", bookId: book, unitId: "ielts-vocabulary-chapter-12-group-02" },
    results: [row],
    summary: { correct: 0, incorrect: 1, total: 1, pending: 0 },
    entryIds: [raw.id],
    reviewIds: [],
    updatedAt: "2025-01-01",
  } as unknown as VocabularySessionRecord;
}
function showResults(results: VocabularySessionRecord | Record<string, unknown>) {
  const sessionRecord = results as VocabularySessionRecord;
  const controller = {
    state: mocks.fb.state,
    resultFilter: "all",
    resultRows: sessionRecord.results,
    setResultFilter: vi.fn(),
    resetResults: vi.fn(),
    retryMistakes: vi.fn(),
    resultReturnTo: "/vocabulary/history/old-session?resultFilter=incorrect",
    preferences: normalizeVocabularyPreferences({ accent: "us" }),
  };
  return render(
    <MemoryRouter>
      <VocabularyPracticeResults
        controller={controller as unknown as VocabularyPracticeController}
        results={sessionRecord}
      />
    </MemoryRouter>,
  );
}

test('a legacy result keeps its saved teaching without borrowing the current part of speech', () => {
  const record = resultsFixture();
  const raw = structuredClone(core());
  raw.senses[0].pos = 'verb';
  raw.senses[0].definition = 'To remove the centre.';
  raw.senses[0].example = 'Core the apple.';
  mocks.fb.state.vocabulary = [raw];
  showResults(record);
  const historical = screen.getByText('An old definition.');
  expect(historical).not.toHaveTextContent(/verb/i);
  expect(screen.getByText('Old example.')).toBeVisible();
});

test('result playback uses the frozen reading and original accent after the current word has changed',async()=>{
  const correction=getVocabularyTeachingPayload().readiness.corrections.find((row)=>row.senseId==='kaikki:5386f9871d2cf75669');
  if (!correction?.originalSense) throw new Error('Missing readiness correction for record');
  const raw=requireReleaseEntry('record');
  const sense: VocabularySense = {...correction.originalSense,id:correction.originalSense.id ?? correction.senseId,pos:correction.originalSense.pos ?? '',definition:correction.definition ?? correction.originalSense.definition ?? '',example:correction.example ?? correction.originalSense.example ?? ''};
  const entry=addVocabularyItem(mocks.fb.state,{...raw,senses:[sense]}).item!;
  const cards=getVocabularyReviewQueue(mocks.fb.state,{entryId:entry.id,senseId:sense.id,mode:'dictation',dueOnly:false});
  const session=updateVocabularySessionAnswer(createVocabularySession(cards,'dictation',{accent:'uk'}),cards[0].id,'recod');
  const record=buildVocabularySessionCommit(mocks.fb.state,session,cards).sessionRecord,before=structuredClone(record);
  entry.senses[0].definition='A personal replacement.';entry.senses[0].source='Personal note';
  showResults(record);
  await userEvent.setup().click(screen.getByRole('button',{name:'Play UK pronunciation of record'}));
  expect(mocks.player.play).toHaveBeenLastCalledWith(expect.objectContaining({term:'record'}),expect.objectContaining({accent:'uk',sense:expect.objectContaining({id:sense.id,definition:sense.definition}),pronunciation:freezeVocabularyPronunciation(raw,sense)}));
  expect(record).toEqual(before);expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

function activeSpellingError(){
  const store=mocks.fb.state;
  const entry=addVocabularyItem(store,{id:'spelling-entry',term:'practise',senses:[{id:'spelling-sense',pos:'verb',definition:'To repeat an activity to improve.',example:'We practise every week.',source:'Personal note'}]}).item!;
  const card=getVocabularyReviewQueue(store,{entryId:entry.id,senseId:'spelling-sense',mode:'dictation',dueOnly:false})[0];
  let session=createVocabularySession([card],'dictation',{},{});
  session=updateVocabularySessionAnswer(session,card.id,'practse');session.submittedAt='2026-10-01T09:00:00Z';
  Object.assign(store,buildVocabularySessionCommit(store,session,[card]).state);
  return {entry:store.vocabulary.find((row)=>row.id===entry.id)!,record:store.vocabularySessions![0],learning:store.vocabularyStates[0]};
}

test('details explain a confirmed written mismatch and keep the remedial action on its exact meaning',async()=>{
  activeSpellingError();const before=JSON.stringify(mocks.fb.state);
  mount('/vocabulary/entry/spelling-entry?senseId=spelling-sense');
  const panel=await screen.findByRole('region',{name:'Next practice'});
  expect(panel).toHaveTextContent('Your written answer did not match the accepted spelling');
  expect(panel).toHaveTextContent('practse');expect(panel).toHaveTextContent('practise');
  expect(panel).toHaveTextContent('3 correct retries');
  const route=new URL(within(panel).getByRole('link',{name:'Practise Dictation'}).getAttribute('href')!,'https://test.test');
  expect(route.searchParams.get('entryId')).toBe('spelling-entry');expect(route.searchParams.get('senseId')).toBe('spelling-sense');
  expect(JSON.stringify(mocks.fb.state)).toBe(before);expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('a result offers one supported follow-up for its current error and returns to the frozen session',()=>{
  const {record,learning}=activeSpellingError();learning.cards.dictation!.due='2099-01-01T00:00:00Z';
  const before=JSON.stringify(mocks.fb.state);showResults(record);
  const panel=screen.getByRole('region',{name:'Suggested follow-up'});
  expect(panel).toHaveTextContent('practise · To repeat an activity to improve.');
  expect(panel).toHaveTextContent('Supporting practice does not clear the original Dictation mistake');
  const route=new URL(within(panel).getByRole('link',{name:'Practise Meaning recall'}).getAttribute('href')!,'https://test.test');
  expect(route.searchParams.get('entryId')).toBe('spelling-entry');expect(route.searchParams.get('senseId')).toBe('spelling-sense');
  expect(route.searchParams.get('returnTo')).toBe('/vocabulary/history/old-session?resultFilter=incorrect');
  expect(screen.getByRole('heading',{name:'0 of 1 correct'})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Retry mistakes'})).toBeInTheDocument();
  expect(JSON.stringify(mocks.fb.state)).toBe(before);expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test.each(['recovered','newer failure','missing snapshot','different meaning'] as const)('results do not revive a %s as current follow-up',change=>{
  const {record,learning,entry}=activeSpellingError();
  if(change==='recovered')learning.wrong.modes.dictation!.active=false;
  if(change==='newer failure')learning.wrong.modes.dictation!.lastFailureAt='2026-10-02T09:00:00Z';
  if(change==='missing snapshot')delete record.cardSnapshots;
  if(change==='different meaning')entry.senses[0].definition='A different personal meaning.';
  showResults(record);
  expect(screen.queryByRole('region',{name:'Suggested follow-up'})).not.toBeInTheDocument();
});
test("historical dictation preserves assessed meaning and offers the current group reference separately", async () => {
  const results = resultsFixture();
  const before = JSON.stringify(results);
  showResults(results);
  expect(screen.getByText('An old definition.')).toBeVisible();
  await userEvent.click(screen.getByText('Current wordbook meaning'));
  expect(screen.getByText(/fruit.*seeds/i)).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "0 of 1 correct" }),
  ).toBeInTheDocument();
  const details = new URL(
    screen.getByRole("link", { name: "Details" }).getAttribute("href")!,
    "https://test.test",
  );
  expect(details.searchParams.get("senseId")).toBe(core().senses[0].id);
  const current = new URL(screen.getByRole('link',{name:'View current meaning'}).getAttribute('href')!, 'https://test.test');
  expect(current.searchParams.get('senseId')).toBe('editorial:core:fruit-centre');
  expect(details.searchParams.get("unitId")).toBe("ielts-vocabulary-chapter-12-group-02");
  await userEvent
    .setup()
    .click(
      screen.getByRole("button", { name: "Play US pronunciation of core" }),
    );
  expect(mocks.player.play).toHaveBeenCalledWith(
    expect.objectContaining({ term: "core" }),
    expect.objectContaining({ accent: "us" }),
  );
  expect(JSON.stringify(results)).toBe(before);
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});
test("non-dictation preserves frozen prompt and adds current definition separately with no production diff", () => {
  const results = resultsFixture("production");
  results.results[0].prompt = "The original question.";
  showResults(results);
  expect(screen.getByText("An old definition.")).toBeInTheDocument();
  expect(screen.getByText("The original question.")).toBeInTheDocument();
  expect(screen.getByText('Current wordbook meaning')).toBeVisible();
  expect(document.querySelector(".practice-answer-difference")).toBeNull();
  const details = new URL(
    screen.getByRole("link", { name: "Details" }).getAttribute("href")!,
    "https://test.test",
  );
  expect(details.searchParams.get("senseId")).toBe(core().senses[0].id);
});
test("wordbook navigation stays active on direct group browsing route", () => {
  render(
    <MemoryRouter
      initialEntries={["/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-01-group-01/words"]}
    >
      <VocabularyNavigation />
    </MemoryRouter>,
  );
  expect(screen.getByRole("link", { name: "Wordbooks" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});
test("edited learner notes remain visible as notes without a context-reviewed heading or image", () => {
  const raw = structuredClone(core());
  const resolved = resolveVocabularyLearningContext(raw, {
    bookId: book,
    unitId: "ielts-vocabulary-chapter-01-group-01",
  });
  raw.senses = [
    {
      ...resolved.sense!,
      usage: "My geology note.",
      collocations: ["my own core phrase"],
      synonyms: ["my synonym note"],
      register: "My note: formal geology reports only.",
    },
  ];
  mocks.fb.state.vocabulary = [raw];
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-01-group-01`);
  expect(
    screen.getByRole("heading", { name: "Meaning" }),
  ).toBeInTheDocument();
  expect(screen.getByText("My geology note.")).toBeInTheDocument();
  expect(screen.getByText("Your collocation notes")).toBeInTheDocument();
  expect(screen.getByText("my own core phrase")).toBeInTheDocument();
  expect(screen.getByText("my synonym note")).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Your register note" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("My note: formal geology reports only."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Reviewed register" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});
test("raw evidence without a review retains response, verification, result and date under entry and matching sense", () => {
  const raw = core();
  mocks.fb.state.vocabularyEvidence = [
    {
      id: "pending-production",
      entryId: raw.id,
      senseId: "editorial:core:fruit-centre",
      sourceType: "personal",
      sourceId: "production",
      mode: "production",
      dimension: "usage",
      response: "I removed the core from the apple.",
      result: "pending",
      verification: "self-reported",
      occurredAt: "2026-10-10T10:00:00Z",
    },
    {
      id: "original-sense",
      entryId: raw.id,
      senseId: raw.senses[0].id,
      sourceType: "personal",
      sourceId: "manual",
      mode: "definition",
      dimension: "meaning",
      response: "My earlier meaning answer.",
      result: "partial",
      verification: "assessed",
      occurredAt: "2026-10-09T10:00:00Z",
    },
    {
      id: "legacy-entry",
      entryId: raw.id,
      sourceType: "personal",
      sourceId: "legacy",
      mode: "production",
      dimension: "usage",
      response: "A saved entry-level response.",
      result: "pending",
      verification: "pending",
      occurredAt: "2026-10-08T10:00:00Z",
    },
    {
      id: "other-entry",
      entryId: "different-word",
      sourceType: "personal",
      sourceId: "other",
      mode: "production",
      dimension: "usage",
      response: "An unrelated response.",
      result: "success",
      verification: "objective",
      occurredAt: "2026-10-07T10:00:00Z",
    },
  ];
  const before = JSON.stringify(mocks.fb.state);
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-12-group-02`);
  const history = screen.getByText(/Learning history \(/).closest("details")!;
  expect(history).not.toHaveAttribute("open");
  const historyView = within(history);
  expect(
    historyView.getByText("I removed the core from the apple."),
  ).toBeInTheDocument();
  expect(
    historyView.getByText("Verification: Self-reported"),
  ).toBeInTheDocument();
  expect(historyView.getAllByText("Result: Pending")).toHaveLength(2);
  expect(historyView.getByText(/^10 Oct, \d{2}:\d{2}$/)).toBeInTheDocument();
  expect(
    historyView.getByText("My earlier meaning answer."),
  ).toBeInTheDocument();
  expect(
    historyView.getByText("A saved entry-level response."),
  ).toBeInTheDocument();
  expect(
    historyView.queryByText("An unrelated response."),
  ).not.toBeInTheDocument();
  expect(
    screen.getAllByText("I removed the core from the apple."),
  ).toHaveLength(1);
  expect(
    screen.queryByText("Learning evidence for this meaning"),
  ).not.toBeInTheDocument();
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});
test("confirmed register content is labelled reviewed while raw public register is not promoted", async () => {
  const raw = core();
  const dictionary=getDictionaryEntryData('core');
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>({ok:true,json:async()=>url.endsWith('index.json')?{core:'aa.json'}:dictionary})));
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-12-group-02`);
  const main = screen
    .getByRole("heading", { name: "Meaning" })
    .closest("section")!;
  expect(
    within(main).getByRole("heading", { name: "Reviewed register" }),
  ).toBeInTheDocument();
  expect(within(main).getByText("General modern English")).toBeInTheDocument();
  const other = (await screen.findByText(/Other dictionary meanings \([1-9]/)).closest("details")!;
  expect(
    within(other).queryByRole("heading", { name: "Reviewed register" }),
  ).not.toBeInTheDocument();
  expect(
    within(other).queryByRole("heading", { name: "Your register note" }),
  ).not.toBeInTheDocument();
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});
test("a register-only learner edit retains a personal label and does not claim context review", () => {
  const raw = structuredClone(core());
  raw.senses = [
    {
      ...resolveVocabularyLearningContext(raw, {
        bookId: book,
        unitId: "ielts-vocabulary-chapter-01-group-01",
      }).sense!,
      register: "My register-only edit.",
    },
  ];
  mocks.fb.state.vocabulary = [raw];
  const before = JSON.stringify(mocks.fb.state);
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-01-group-01`);
  expect(
    screen.getByRole("heading", { name: "Your register note" }),
  ).toBeInTheDocument();
  expect(screen.getByText("My register-only edit.")).toBeInTheDocument();
  expect(
    screen.queryByText("Selected group meaning"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Reviewed register" }),
  ).not.toBeInTheDocument();
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});
test("failed familiarity saving remains distinct from evidence and allows retry without changing stored records", async () => {
  const raw = structuredClone(core());
  mocks.fb.state.vocabulary = [raw];
  mocks.fb.state.vocabularyEvidence = [
    {
      entryId: raw.id,
      senseId: "editorial:core:fruit-centre",
      sourceType: "personal",
      sourceId: "production",
      mode: "production",
      dimension: "usage",
      response: "A previously submitted response.",
      result: "pending",
      verification: "pending",
      occurredAt: "2026-10-10T10:00:00Z",
    },
  ];
  const before = JSON.stringify(mocks.fb.state);
  let finishSave!: (value: boolean) => void;
  mocks.fb.persistNow
    .mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishSave = resolve;
        }),
    )
    .mockResolvedValueOnce(true);
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-12-group-02`);
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("combobox", { name: "Familiarity for this meaning" }),
  );
  await user.click(screen.getByRole("option", { name: "Familiar" }));
  expect(
    screen.queryByText("Familiarity could not be saved. Try again."),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: "Familiarity for this meaning" }),
  ).toBeDisabled();
  expect(mocks.fb.persistNow).toHaveBeenCalledTimes(1);
  finishSave(false);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Familiarity could not be saved. Try again.",
  );
  const history = screen.getByText(/Learning history \(/).closest("details")!;
  expect(
    within(history).getByText("A previously submitted response."),
  ).toBeInTheDocument();
  expect(
    within(history).getByText("Verification: Pending"),
  ).toBeInTheDocument();
  expect(within(history).getByText("Result: Pending")).toBeInTheDocument();
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
  await user.click(
    screen.getByRole("combobox", { name: "Familiarity for this meaning" }),
  );
  await user.click(screen.getByRole("option", { name: "Familiar" }));
  await waitFor(() =>
    expect(
      screen.queryByText("Familiarity could not be saved. Try again."),
    ).not.toBeInTheDocument(),
  );
  expect(mocks.fb.persistNow).toHaveBeenCalledTimes(2);
  expect(mocks.fb.persistNow.mock.calls[1][0].vocabularyEvidence).toEqual(
    mocks.fb.state.vocabularyEvidence,
  );
});
test("a deliberate familiarity save targets the displayed new stable sense without retargeting the original", async () => {
  const raw = structuredClone(core());
  mocks.fb.state.vocabulary = [raw];
  mocks.fb.persistNow.mockResolvedValue(true);
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-12-group-02`);
  await userEvent
    .setup()
    .click(
      screen.getByRole("combobox", { name: "Familiarity for this meaning" }),
    );
  await userEvent
    .setup()
    .click(screen.getByRole("option", { name: "Familiar" }));
  const saved = mocks.fb.persistNow.mock.calls[0][0] as TestContextState;
  expect(
    saved.vocabularyStates.find((row) => row.manualStatus === "familiar")
      ?.senseId,
  ).toBe("editorial:core:fruit-centre");
  expect(
    saved.vocabulary[0].senses.some(
      (sense) => sense.id === raw.senses[0].id,
    ),
  ).toBe(true);
  expect(saved.vocabularyReviews).toHaveLength(0);
});

test("source switching removes the old requested sense and preserves the list return", async () => {
  const raw = structuredClone(core());
  mount(
    `/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-12-group-02&senseId=editorial%3Acore%3Afruit-centre&returnTo=%2Fvocabulary%3Fsearch%3Dcore`,
  );
  const sources = screen.getByRole("region", { name: "Wordbook sources" });
  const links = within(sources).getAllByRole("link");
  expect(links.length).toBeGreaterThan(1);
  const target = links.find(
    (link) =>
      new URL(link.getAttribute("href")!, "https://test.test").searchParams.get(
        "unitId",
      ) === "ielts-vocabulary-chapter-01-group-01",
  )!;
  const next = new URL(target.getAttribute("href")!, "https://test.test");
  expect(next.searchParams.has("senseId")).toBe(false);
  expect(next.searchParams.get("returnTo")).toBe("/vocabulary?search=core");
  await userEvent.setup().click(target);
  expect(
    screen.getByRole("link", { name: "Back to vocabulary" }),
  ).toHaveAttribute("href", "/vocabulary?search=core");
  expect(
    screen
      .getByRole("heading", { name: "Meaning" })
      .closest("section"),
  ).not.toHaveTextContent("The hard central part of a fruit");
  expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test("automatic mastery and manual override are distinct, restoring automatic only changes preference", async () => {
  const raw = structuredClone(core());
  mocks.fb.state.vocabulary = [raw];
  mocks.fb.state.vocabularyStates = [
    {
      id: "state",
      entryId: raw.id,
      senseId: "editorial:core:fruit-centre",
      statusSource: "manual",
      manualStatus: "mastered",
      dimensions: {} as VocabularyState['dimensions'],
      cards: {},
      wrong: { active: false, successesSinceFailure: 0, modes: {} },
      reviewCount: 0,
      updatedAt: raw.updatedAt,
    },
  ];
  mocks.fb.persistNow.mockResolvedValue(true);
  mount(`/vocabulary/entry/${raw.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-12-group-02`);
  expect(screen.getByText("System estimate").nextElementSibling).toHaveTextContent("New");
  expect(screen.getByText("Familiarity").nextElementSibling).toHaveTextContent("Mastered · set by you");
  const before = JSON.stringify(mocks.fb.state);
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Use automatic" }));
  const draft = mocks.fb.persistNow.mock.calls[0][0] as TestContextState;
  expect(
    draft.vocabularyStates.find(
      (row) => row.senseId === "editorial:core:fruit-centre",
    )?.statusSource,
  ).toBe("automatic");
  expect(draft.vocabularyReviews).toEqual([]);
  expect(draft.vocabularyEvidence).toEqual([]);
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
});

test("one linked dictation event appears once with both dimensions and truthful historical failure", () => {
  const raw = structuredClone(core());
  raw.term = "colour";
  mocks.fb.state.vocabulary = [raw];
  const review = {
    id: "event",
    entryId: raw.id,
    senseId: raw.senses[0].id,
    mode: "dictation" as const,
    result: "failure" as const,
    response: "color",
    occurredAt: "2026-10-10T10:00:00Z",
    updatedAt: "2026-10-10T10:00:00Z",
  };
  mocks.fb.state.vocabularyReviews = [review];
  mocks.fb.state.vocabularyEvidence = (["listening", "spelling"] as const).map(
    (dimension) => ({
      ...review,
      id: `event:${dimension}`,
      dimension,
      sourceType: "personal" as const,
      sourceId: "event",
      verification: "objective" as const,
    }),
  );
  mount(`/vocabulary/entry/${raw.id}`);
  expect(screen.getAllByText("color")).toHaveLength(1);
  expect(screen.getByText("Listening + Spelling")).toBeInTheDocument();
  expect(screen.getByText("Result: Failure")).toBeInTheDocument();
  expect(
    screen.getByText(/historical result remains Failure/),
  ).toBeInTheDocument();
  expect(screen.getByText(/Learning history \(1\)/)).toBeInTheDocument();
});

test("steward with collected verb sense still edits the Transport and travel noun sense", async () => {
  const steward = requireReleaseEntry("steward");
  const verbSense = {
    id: "kaikki:c20fd686aa0d8300ef",
    pos: "verb",
    definition: "To act as the steward or caretaker of (something).",
    example: "Volunteers stewarded the reserve.",
    source: "English Wiktionary via Kaikki.org",
    sourceUrl: "https://en.wiktionary.org/wiki/steward#English",
    license: "CC-BY-SA-4.0",
  };
  steward.senses = [verbSense, ...steward.senses];
  steward.sources = [{ type: "personal", id: `dictionary:${verbSense.id}`, senseId: verbSense.id }];
  mocks.fb.state.vocabulary = [steward];
  mocks.fb.setEditingVocabularyId = vi.fn();
  mocks.fb.setVocabularySeed = vi.fn();
  mount(`/vocabulary/entry/${steward.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-14-group-01`);
  const meaningSection = (await screen.findByRole("heading", { name: "Meaning" })).closest("section")!;
  expect(meaningSection).not.toHaveTextContent("To act as the steward or caretaker");
  await userEvent.setup().click(screen.getByRole("button", { name: "Edit" }));
  expect(mocks.fb.setEditingVocabularyId).toHaveBeenCalledWith(steward.id);
  expect(mocks.fb.setVocabularySeed).toHaveBeenCalledWith(
    expect.objectContaining({
      id: steward.id,
      editSense: expect.objectContaining({ pos: "noun" }),
    }),
  );
  expect(mocks.fb.openModal).toHaveBeenCalledWith("vocabulary");
});

test("historical practice results for range keep the tested PR #42 noun meaning and disclose the updated Actions verb meaning", async () => {
  const raw = requireReleaseEntry("range");
  const oldSense = {
    id: "kaikki:f95bb821d396bdb939",
    pos: "noun",
    definition: "Selection, array.",
    example: "The training covered a wide range of practical skills.",
    source: "English Wiktionary via Kaikki.org",
    sourceUrl: "https://en.wiktionary.org/wiki/range#English",
    license: "CC-BY-SA-4.0",
  };
  const savedEntry = addVocabularyItem(mocks.fb.state, {
    ...raw,
    senses: [oldSense, ...raw.senses.filter((s) => s.id !== oldSense.id)],
    sources: [{ type: "wordbook", id: "ielts-vocabulary:ielts-vocabulary-chapter-20-group-04:" + raw.id, bookId: "ielts-vocabulary", unitId: "ielts-vocabulary-chapter-20-group-04" }],
  }).item!;
  const record = {
    id: "range-history-session",
    mode: "dictation",
    status: "submitted",
    startedAt: "2026-11-24T10:00:00Z",
    submittedAt: "2026-11-24T10:02:00Z",
    filter: { bookId: "ielts-vocabulary", unitId: "ielts-vocabulary-chapter-20-group-04" },
    selection: { kind: "unit", bookId: "ielts-vocabulary", unitId: "ielts-vocabulary-chapter-20-group-04" },
    preferences: { accent: "uk" },
    summary: { total: 1, correct: 1, incorrect: 0, pending: 0, unanswered: 0 },
    cardSnapshots: [{ id: "card-range", entry: { ...savedEntry, senses: [oldSense] }, senseId: oldSense.id }],
    results: [{
      cardId: "card-range",
      entryId: raw.id,
      senseId: oldSense.id,
      term: "range",
      response: "range",
      expectedAnswer: "range",
      result: "success",
      definition: oldSense.definition,
      example: oldSense.example,
      context: { bookId: "ielts-vocabulary", unitId: "ielts-vocabulary-chapter-20-group-04" },
    }],
  };
  showResults(record);
  expect(screen.getByText("Selection, array.")).toBeVisible();
  await userEvent.setup().click(screen.getByText("Current wordbook meaning"));
  expect(screen.getByText("To vary or extend within specified limits.")).toBeVisible();
  const currentLink = new URL(screen.getByRole("link", { name: "View current meaning" }).getAttribute("href")!, "https://test.test");
  expect(currentLink.searchParams.get("senseId")).toBe("kaikki:3b067d9485d2a34516");
});

test("occur in Conflict and competition Group 3 highlights occurred in Word details", async () => {
  const occur = requireReleaseEntry("occur");
  mount(`/vocabulary/entry/${occur.id}?bookId=ielts-vocabulary&unitId=ielts-vocabulary-chapter-18-group-03`);
  const mark = await screen.findByText("occurred", { selector: "mark.vocabulary-example-target" });
  expect(mark).toBeVisible();
});

test("historical practice results for revise keep the tested PR #42 exam sense and disclose the restored amend-writing sense", async () => {
  const raw = requireReleaseEntry("revise");
  const oldSense = {
    id: "kaikki:7db231fca0dc078227",
    pos: "verb",
    definition: "To study something again in preparation for an exam. Common in British English.",
    example: "She plans to revise for her chemistry exam this weekend.",
    source: "English Wiktionary via Kaikki.org",
    sourceUrl: "https://en.wiktionary.org/wiki/revise#English",
    license: "CC-BY-SA-4.0",
  };
  const savedEntry = addVocabularyItem(mocks.fb.state, {
    ...raw,
    senses: [oldSense, ...raw.senses.filter((s) => s.id !== oldSense.id)],
    sources: [{ type: "wordbook", id: "ielts-vocabulary:ielts-vocabulary-chapter-05-group-06:" + raw.id, bookId: "ielts-vocabulary", unitId: "ielts-vocabulary-chapter-05-group-06" }],
  }).item!;
  const record = {
    id: "revise-history-session",
    mode: "dictation",
    status: "submitted",
    startedAt: "2026-11-24T11:00:00Z",
    submittedAt: "2026-11-24T11:02:00Z",
    filter: { bookId: "ielts-vocabulary", unitId: "ielts-vocabulary-chapter-05-group-06" },
    selection: { kind: "unit", bookId: "ielts-vocabulary", unitId: "ielts-vocabulary-chapter-05-group-06" },
    preferences: { accent: "uk" },
    summary: { total: 1, correct: 1, incorrect: 0, pending: 0, unanswered: 0 },
    cardSnapshots: [{ id: "card-revise", entry: { ...savedEntry, senses: [oldSense] }, senseId: oldSense.id }],
    results: [{
      cardId: "card-revise",
      entryId: raw.id,
      senseId: oldSense.id,
      term: "revise",
      response: "revise",
      expectedAnswer: "revise",
      result: "success",
      definition: oldSense.definition,
      example: oldSense.example,
      context: { bookId: "ielts-vocabulary", unitId: "ielts-vocabulary-chapter-05-group-06" },
    }],
  };
  showResults(record);
  expect(screen.getByText("To study something again in preparation for an exam. Common in British English.")).toBeVisible();
  await userEvent.setup().click(screen.getByText("Current wordbook meaning"));
  expect(screen.getByText("To review, alter and amend something, especially written work.")).toBeVisible();
  const currentLink = new URL(screen.getByRole("link", { name: "View current meaning" }).getAttribute("href")!, "https://test.test");
  expect(currentLink.searchParams.get("senseId")).toBe("kaikki:6403081f8791569c23");
});
