import { act, fireEvent, render, screen, cleanup, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { loadVocabularySenseDiagrams } from '../../domain/vocabulary/senseDiagrams';
import { addVocabularyItem } from "../../domain/vocabulary";
import { emptyState } from "../../domain";
import { DictionarySenses, resetDictionaryCache } from "./DictionarySenses";
import "@testing-library/jest-dom/vitest";
import { selectChoice } from '../../../tests/selectChoice';
import diagrams from '../../domain/vocabulary/senseDiagrams.json';
import { registerVocabularyTeaching, vocabularyTeaching } from '../../domain/vocabulary/runtimeData';
import type { VocabularyEntry, VocabularySense, VocabularyStore } from '../../domain/vocabulary/types';
import { ensureVocabularyTeachingRegistered, getDictionaryEntryData, getDictionaryIndexData, getVocabularyCatalogData } from '../../../tests/helpers/vocabDataCache';
ensureVocabularyTeachingRegistered();
type TestDictionaryFb = {
  state?: VocabularyStore;
  stateRef: { current: VocabularyStore };
  persistNow: ReturnType<typeof vi.fn>;
  vocabularyCatalogRevision?: number;
};
const mocks = vi.hoisted(() => ({ current: null as unknown as TestDictionaryFb }));
vi.mock("../../context/FieldbookContext", () => ({
  useFieldbook: () => mocks.current,
}));
beforeAll(() => loadVocabularySenseDiagrams());
beforeEach(() => resetDictionaryCache());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const sourceSense = {
  id: "wiki:1",
  definition: "To lessen severity.",
  example: "The measure mitigates hardship.",
  pos: "verb",
  source: "English Wiktionary",
  attribution: "English Wiktionary contributors",
  license: "CC-BY-SA-4.0",
  sourceUrl: "https://en.wiktionary.org/wiki/mitigate",
};
const dictionaryFetch = (senses = [sourceSense]) => vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('index.json') ? { mitigate: 'aa.json' } : { senses } }));

test('one additional dictionary meaning is readable without redundant search and word-class filters', async () => {
  const { entry } = fixture();
  vi.stubGlobal('fetch', dictionaryFetch());
  render(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
  await screen.findByText(sourceSense.definition);
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  expect(screen.getByRole('button', { name:'Practise this sense' })).toBeVisible();
  expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
});

function requireCatalogEntry(term: string): VocabularyEntry {
  const found = getVocabularyCatalogData().entries.find((entry) => entry.term === term);
  if (!found) throw new Error(`Missing catalog entry: ${term}`);
  return { createdAt: '', updatedAt: '', ...found };
}

function priorityFixture(term: string) {
  const { save } = fixture();
  const entry = requireCatalogEntry(term);
  const index = getDictionaryIndexData();
  const dictionary = getDictionaryEntryData(term);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('index.json') ? index : dictionary })));
  return { entry, dictionary, save };
}

test('everyday meanings keep source numbers while All retains specialist and historical meanings without browsing writes', async () => {
  const { entry, dictionary, save } = priorityFixture('sensitive');
  const sources = vi.fn();
  render(<MemoryRouter><DictionarySenses entry={entry} excludeSenses={[dictionary.senses[2]]} onSources={sources} /></MemoryRouter>);
  await screen.findByText('Other dictionary meanings (9)');
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  expect(screen.getByRole('button', { name: 'Everyday meanings (5)' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getAllByRole('button', { name: 'Practise this sense' })).toHaveLength(5);
  const general = vocabularyTeaching.readiness.corrections.find(row => row.entryId === entry.id && row.senseId === dictionary.senses[1].id)!;
  expect(within(screen.getByText(general.definition!).closest('section')!).getByRole('heading', { name: 'Meaning 2' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'All meanings (9)' }));
  expect(screen.getAllByRole('button', { name: 'Practise this sense' })).toHaveLength(9);
  expect(screen.getAllByText('Specialist')).toHaveLength(3);
  expect(screen.getByText('Historical')).toBeInTheDocument();
  expect(within(screen.getByText(general.definition!).closest('section')!).getByRole('heading', { name: 'Meaning 2' })).toBeInTheDocument();
  await waitFor(() => expect(sources).toHaveBeenLastCalledWith(expect.arrayContaining(dictionary.senses.filter((_, at) => at !== 2).map(sense => expect.objectContaining({ id: sense.id })))));
  fireEvent.click(screen.getByRole('button', { name: 'Everyday meanings (5)' }));
  expect(save).not.toHaveBeenCalled();
  expect(mocks.current.stateRef.current.vocabularyEvidence).toEqual([]);
});

test('dictionary filters wait for loaded meanings rather than displaying temporary zero counts', async () => {
  const { entry, dictionary } = priorityFixture('sensitive');
  const primary = vocabularyTeaching.readiness.defaults.find(row => row.entryId === entry.id)!.sense;
  const index = getDictionaryIndexData();
  let finish!: (value: { ok: boolean; json?: () => Promise<unknown> }) => void;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('index.json')
    ? { ok: true, json: async () => index }
    : new Promise(resolve => { finish = resolve; })));
  render(<MemoryRouter><DictionarySenses entry={entry} excludeSenses={[primary]} /></MemoryRouter>);
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  expect(screen.getByText('Loading dictionary meanings…')).toBeVisible();
  expect(screen.queryByRole('group', { name: 'Dictionary meaning filter' })).not.toBeInTheDocument();
  await act(async () => finish({ ok: true, json: async () => dictionary }));
  expect(await screen.findByRole('button', { name: 'Everyday meanings (5)' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'All meanings (9)' })).toBeVisible();
});

test('specialist and historical meanings do not become a learning recommendation when the everyday meaning is already displayed', async () => {
  const { entry, dictionary } = priorityFixture('efficient');
  render(<MemoryRouter><DictionarySenses entry={entry} excludeSenses={[dictionary.senses[0]]} /></MemoryRouter>);
  await screen.findByText('Other dictionary meanings (4)');
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  expect(screen.getByRole('button', { name: 'Everyday meanings (0)' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('button', { name: /^With learning notes/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Practise this sense' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'All meanings (4)' }));
  expect(screen.getAllByRole('button', { name: 'Practise this sense' })).toHaveLength(4);
});

test('explicit All, search and POS survive late priority teaching while unclassified source meanings stay reachable', async () => {
  const { entry } = fixture();
  const originalCorrections = vocabularyTeaching.readiness.corrections.slice();
  const noun = { ...sourceSense, id: 'priority-noun', definition: 'A consideration of severity.', pos: 'noun' };
  const fetch = dictionaryFetch([sourceSense, noun]);
  vi.stubGlobal('fetch', fetch);
  const view = render(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
  try {
    await screen.findByText(noun.definition);
    fireEvent.click(screen.getByText(/Other dictionary meanings/));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'severity' } });
    await selectChoice(screen.getByRole('combobox'), 'Noun');
    registerVocabularyTeaching({ ...vocabularyTeaching, readiness: { ...vocabularyTeaching.readiness, corrections: [
      { entryId: entry.id, senseId: sourceSense.id, originalSense: sourceSense, definition: sourceSense.definition, example: sourceSense.example,
        collocations: ['mitigate risk'], distinctions: ['Reduce is broader.'] },
    ] } });
    mocks.current = { ...mocks.current, vocabularyCatalogRevision: 1 };
    view.rerender(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
    await screen.findByRole('button', { name: 'All meanings (2)' });
    fireEvent.click(screen.getByRole('button', { name: 'All meanings (2)' }));
    registerVocabularyTeaching({ ...vocabularyTeaching, readiness: { ...vocabularyTeaching.readiness, corrections: [
      { ...vocabularyTeaching.readiness.corrections.find(row => row.entryId === entry.id && row.senseId === sourceSense.id)!, learningPriority: 'general' } as unknown as (typeof vocabularyTeaching.readiness.corrections)[number],
    ] } });
    mocks.current = { ...mocks.current, vocabularyCatalogRevision: 2 };
    view.rerender(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
    expect(await screen.findByText(noun.definition)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All meanings (2)' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Everyday meanings (1)' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('searchbox')).toHaveValue('severity');
    expect(screen.getByRole('combobox')).toHaveTextContent('Noun');
    fireEvent.click(screen.getByRole('button', { name: 'Everyday meanings (1)' }));
    expect(screen.getByText('No meanings match your filters.')).toBeInTheDocument();
    expect(screen.getByText('Try different words or choose All meanings.')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    vocabularyTeaching.readiness.corrections.splice(0, vocabularyTeaching.readiness.corrections.length, ...originalCorrections);
    registerVocabularyTeaching(vocabularyTeaching);
  }
});

test('source headings remain in All meanings without being offered as meanings to practise', async () => {
  fixture();
  const entry = requireCatalogEntry('address');
  const index = getDictionaryIndexData();
  const dictionary = getDictionaryEntryData('address');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('index.json') ? index : dictionary })));
  render(<MemoryRouter><DictionarySenses entry={entry} excludeSenses={[]} /></MemoryRouter>);
  await screen.findByText((_, node) => node?.matches('blockquote') === true && node.textContent === 'Please write the return address on the envelope.');
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  expect(screen.queryByText('Source grouping: uses involving direction, communication and location.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^All meanings/ }));
  const heading = screen.getByText('Source grouping: uses involving direction, communication and location.');
  const group = within(heading.closest('section')!);
  expect(group.getByText('Meaning group')).toBeInTheDocument();
  expect(group.queryByRole('button', { name: 'Practise this sense' })).not.toBeInTheDocument();
  expect(group.getByRole('heading', { name: 'Examples of grouped uses' })).toBeInTheDocument();
});

test('a source phrase list is accessible under All meanings as a usage reference', async () => {
  fixture();
  const entry = requireCatalogEntry('lead');
  const index = getDictionaryIndexData();
  const dictionary = getDictionaryEntryData('lead');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('index.json') ? index : dictionary })));
  render(<MemoryRouter><DictionarySenses entry={entry} excludeSenses={[]} /></MemoryRouter>);
  // The inflected headword "leads" is now highlighted, so the sentence spans a <mark>.
  await screen.findByText((_, node) => node?.tagName === 'BLOCKQUOTE' && node.textContent === 'She leads a team of six researchers.');
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  expect(screen.queryByText('Source usage note: lead occurs in several phrasal verbs.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^All meanings/ }));
  const section = within(screen.getByText('Source usage note: lead occurs in several phrasal verbs.').closest('section')!);
  expect(section.getByText('Usage reference')).toBeInTheDocument();
  expect(section.getByText('Reading note')).toBeInTheDocument();
  expect(section.getByRole('heading', { name: 'Related phrases' })).toBeInTheDocument();
  expect(section.queryByRole('button', { name: 'Practise this sense' })).not.toBeInTheDocument();
});

test('an extracted antonym list is a separate reference without an exercise or sentence highlighting', async () => {
  const { entry } = fixture();
  const source = { ...sourceSense, id: 'antonyms', definition: 'aggravate, worsen', example: '' };
  const after = { ...source, definition: 'Antonyms of mitigate.', example: 'To worsen a problem is the opposite of mitigating it.' };
  vi.stubGlobal('fetch', dictionaryFetch([source, sourceSense]));
  const corrections = vocabularyTeaching.readiness.corrections.slice();
  try {
    registerVocabularyTeaching({ ...vocabularyTeaching, readiness: { ...vocabularyTeaching.readiness, corrections: [{
      entryId: entry.id, senseId: source.id, originalSense: source, variantId: 'opposites',
      definition: after.definition, example: after.example,
      antonymReference: { targetSenseId: sourceSense.id, targetSourceHash: 'a'.repeat(64), sourceTerms: ['aggravate', 'worsen'] },
      contentVariant: { schemaVersion: 1, workItemId: 'opposites', sourceHash: 'source', beforeDisplayHash: 'before',
        reviewedMaterialHash: 'material', afterDisplayHash: 'after', sourceView: true, scopes: [{ kind: 'dictionary-source' }],
        beforeContent: source, afterContent: after },
    }] } });
    render(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
    const heading = await screen.findByText('Antonym reference');
    fireEvent.click(screen.getByText(/Other dictionary meanings/));
    const section = heading.closest('section')!;
    expect(within(section).getByText(after.definition)).toBeVisible();
    expect(within(section).getByText(after.example)).toBeVisible();
    expect(within(section).queryByText('Reading note')).not.toBeInTheDocument();
    expect(section.querySelector('button, blockquote, mark')).toBeNull();
    expect(screen.getByRole('button', { name: 'Practise this sense' })).toBeVisible();
  } finally {
    vocabularyTeaching.readiness.corrections.splice(0, vocabularyTeaching.readiness.corrections.length, ...corrections);
    registerVocabularyTeaching(vocabularyTeaching);
  }
});

test('late teaching updates displayed meanings while retaining filters and the cached source', async () => {
  const { entry } = fixture();
  const fetch = dictionaryFetch([sourceSense, { ...sourceSense, id:'late-other', definition:'A separate consideration.', pos:'noun' }]);
  vi.stubGlobal('fetch', fetch);
  const corrections = vocabularyTeaching.readiness.corrections.slice();
  const view = render(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
  try {
    await screen.findByText(sourceSense.definition);
    fireEvent.click(screen.getByText(/Other dictionary meanings/));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'mitigate' } });
    await selectChoice(screen.getByRole('combobox'), 'Verb');
    registerVocabularyTeaching({ ...vocabularyTeaching, readiness: { ...vocabularyTeaching.readiness, corrections: [
      { entryId: entry.id, senseId: sourceSense.id, originalSense: sourceSense,
        definition: sourceSense.definition, example: 'In this older passage, mitigate means lessen severity.', exampleKind: 'reading-note',
        collocations: ['mitigate flood damage'], distinctions: ['Reduce has a broader meaning.'] },
    ] } });
    mocks.current = { ...mocks.current, vocabularyCatalogRevision: 1 };
    view.rerender(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
    expect(await screen.findByText('In this older passage, mitigate means lessen severity.')).toBeInTheDocument();
    expect(screen.getByText('Reading note')).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toHaveValue('mitigate');
    expect(screen.getByRole('combobox')).toHaveTextContent('Verb');
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    vocabularyTeaching.readiness.corrections.splice(0, vocabularyTeaching.readiness.corrections.length, ...corrections);
    registerVocabularyTeaching(vocabularyTeaching);
  }
});

test('a spelling-error reference remains readable without offering it as a correct meaning to practise', async () => {
  fixture();
  const entry = requireCatalogEntry('effect');
  const index = getDictionaryIndexData();
  const dictionary = getDictionaryEntryData('effect');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('index.json') ? index : dictionary })));
  render(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
  await screen.findByText(/Other dictionary meanings/);
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  fireEvent.click(screen.getByRole('button', { name: /^All meanings/ }));
  const definition = await screen.findByText('A recorded spelling error for affect when the intended meaning is influence.');
  const note = definition.closest('section')!;
  expect(within(note).getByText('Spelling reference')).toBeInTheDocument();
  expect(within(note).queryByRole('button', { name: 'Practise this sense' })).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Practise this sense' }).length).toBeGreaterThan(0);
});

test('bank keeps reference reading notes in All meanings without presenting them as enriched learning meanings', async () => {
  const { entry } = fixture();
  const index = getDictionaryIndexData();
  const dictionary = getDictionaryEntryData('bank');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('index.json') ? { bank: index.bank } : dictionary })));
  render(<MemoryRouter><DictionarySenses entry={{ ...entry, id: 've-7c704483', term: 'bank' }} excludeSenses={[]} /></MemoryRouter>);
  await screen.findByText((_, node) => node?.matches('blockquote') === true && node.textContent === 'We sat on the bank of the river and watched the boats.');
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  expect(screen.queryByText('A surname.')).not.toBeInTheDocument();
  expect(screen.queryByText('A family name.')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'With learning notes (20)' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('status')).toHaveTextContent('20 of 20 meanings');
  fireEvent.click(screen.getByRole('button', { name: 'All meanings (45)' }));
  expect(screen.getByText('A family name.')).toBeInTheDocument();
  expect(screen.getByText('Bank is a surname, written with an initial capital.')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('45 of 45 meanings');
  fireEvent.click(screen.getByRole('button', { name: 'With learning notes (20)' }));
  expect(screen.queryByText('A surname.')).not.toBeInTheDocument();
  expect(screen.queryByText('A family name.')).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('20 of 20 meanings');
});

test('a dictionary diagram can be previewed and closed without saving a meaning or leaving the page', async () => {
  const { entry, save } = fixture();
  const index = getDictionaryIndexData();
  const dictionary = getDictionaryEntryData('bank');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('index.json') ? { bank: index.bank } : dictionary })));
  render(<MemoryRouter initialEntries={['/vocabulary/entry/bank']}><DictionarySenses entry={{ ...entry, id: 've-7c704483', term: 'bank' }} excludeSenses={[]} /><Route /></MemoryRouter>);
  const diagram = diagrams.find(row => row.kind === 'river-bank')!;
  const definition = await screen.findByText(diagram.definition);
  const meaning = within(definition.closest('section')!);
  const user = userEvent.setup();
  await user.click(screen.getByText(/Other dictionary meanings/));
  expect(meaning.queryByRole('img')).not.toBeInTheDocument();
  await user.click(meaning.getByText('View diagram'));
  expect(await meaning.findByRole('img', { name: /^bank:/ })).toBeVisible();
  await user.click(meaning.getByText('View diagram'));
  await waitFor(() => expect(meaning.queryByRole('img')).not.toBeInTheDocument());
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText('/vocabulary/entry/bank')).toBeInTheDocument();
  expect(mocks.current.stateRef.current.vocabularyEvidence).toEqual([]);
});

test('a revised learning meaning excludes its original dictionary version by sense identity', async () => {
  const { entry } = fixture();
  const revised = { ...sourceSense, definition: 'To make something harmful less severe.', example: 'The new barriers mitigate flood damage.' };
  vi.stubGlobal('fetch', dictionaryFetch([sourceSense, { ...sourceSense, id:'wiki:other', definition:'To make a punishment less severe.' }]));
  const view=render(<MemoryRouter><DictionarySenses entry={entry} excludeSenses={[revised]} /></MemoryRouter>);
  await screen.findByText('To make a punishment less severe.');
  expect(screen.queryByText('To lessen severity.')).not.toBeInTheDocument();
  expect(screen.getByText('Other dictionary meanings (1)')).toBeInTheDocument();
  view.rerender(<MemoryRouter><DictionarySenses entry={entry} excludeSenses={[{...revised,id:'wiki:other'}]} /></MemoryRouter>);
  expect(await screen.findByText('To lessen severity.')).toBeInTheDocument();
  expect(screen.queryByText('To make a punishment less severe.')).not.toBeInTheDocument();
});
function fixture() {
  const state = emptyState();
  const entry = addVocabularyItem(state, {
    term: "mitigate",
    meaning: "Reduce an adverse effect.",
  }).item!;
  const save = vi.fn(async (draft) => {
    mocks.current.stateRef.current = draft;
    return true;
  });
  mocks.current = { stateRef: { current: state }, persistNow: save };
  return { entry, save };
}

test('dictionary search finds examples and learning notes, combines with part of speech and clears empty results', async () => {
  const { entry } = fixture();
  const noun = { ...sourceSense, id: 'noun', pos: 'noun', definition: 'A lessening of severity.', example: 'The barriers provided protection.' };
  const noted = { ...sourceSense, collocations: ['mitigate flood damage'], distinctions: ['Reduce is a broader word.'] };
  vi.stubGlobal('fetch', dictionaryFetch([noted, noun]));
  const sources = vi.fn();
  render(<MemoryRouter><DictionarySenses entry={entry} onSources={sources} /></MemoryRouter>);
  await screen.findByText(noun.definition);
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  const search = screen.getByRole('searchbox', { name: 'Search dictionary meanings' });
  fireEvent.change(search, { target: { value: ' FLOOD   DAMAGE ' } });
  expect(screen.getByText(sourceSense.definition)).toBeInTheDocument();
  expect(screen.queryByText(noun.definition)).not.toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('1 of 2 meanings');
  await selectChoice(screen.getByRole('combobox', { name: 'Dictionary part of speech' }), 'Noun');
  expect(screen.getByText('No meanings match your filters.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(search).toHaveValue('');
  expect(screen.getByText(noun.definition)).toBeInTheDocument();
  fireEvent.change(search, { target: { value: 'protection' } });
  expect(screen.getByText(noun.definition)).toBeInTheDocument();
  expect(screen.queryByText(sourceSense.definition)).not.toBeInTheDocument();
  await waitFor(() => expect(sources).toHaveBeenLastCalledWith([noted, noun]));
});

test('switching dictionary coverage preserves search and makes unreviewed matches available explicitly', async () => {
  const { entry } = fixture();
  const noted = { ...sourceSense, editorial: { source: 'Review', license: 'CC-BY-4.0', attribution: 'Contributors' }, collocations: ['mitigate risk'], distinctions: ['Reduce is broader.'] };
  const historical = { ...sourceSense, id: 'historical', pos: 'noun', definition: 'A historical consideration.', usage: 'Archaic.' };
  vi.stubGlobal('fetch', dictionaryFetch([noted, historical]));
  render(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
  await screen.findByText(noted.definition);
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  const search = screen.getByRole('searchbox', { name: 'Search dictionary meanings' });
  fireEvent.change(search, { target: { value: 'archaic' } });
  expect(screen.getByText('No meanings match your filters.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'All meanings (2)' }));
  expect(search).toHaveValue('archaic');
  expect(screen.getByText(historical.definition)).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('1 of 2 meanings');
});

test('changing the word resets dictionary search and part of speech', async () => {
  const { entry } = fixture();
  const other = { ...sourceSense, id: 'other', pos: 'noun', definition: 'Another word’s meaning.' };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, json: async () => url.endsWith('index.json') ? { mitigate: 'aa.json', other: 'bb.json' } : { senses: [url.includes('aa.json') ? sourceSense : other, { ...sourceSense, id:'second-reset', definition:'A separate meaning.' }] } })));
  const view = render(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
  await screen.findByText(sourceSense.definition);
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search dictionary meanings' }), { target: { value: 'severity' } });
  await selectChoice(screen.getByRole('combobox', { name: 'Dictionary part of speech' }), 'Verb');
  view.rerender(<MemoryRouter><DictionarySenses entry={{ ...entry, id: 'other', term: 'other' }} /></MemoryRouter>);
  await screen.findByText(other.definition);
  expect(screen.getByRole('searchbox', { name: 'Search dictionary meanings' })).toHaveValue('');
  expect(screen.getByRole('combobox', { name: 'Dictionary part of speech' })).toHaveTextContent('All parts of speech');
});
function Route() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}
test('slow dictionary retry starts a fresh fetch and an older rejection cannot clear the new cache', async () => {
  vi.useFakeTimers();
  const { entry } = fixture();
  let rejectOld!: (error: Error) => void;
  const fetcher = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; }))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ mitigate: 'aa.json' }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ senses: [sourceSense] }) });
  vi.stubGlobal('fetch', fetcher);
  render(<MemoryRouter><DictionarySenses entry={entry} /></MemoryRouter>);
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  expect(screen.getByRole('status')).toHaveTextContent('Loading dictionary meanings…');
  expect(screen.queryByRole('button', { name: 'Retry dictionary' })).not.toBeInTheDocument();
  act(() => vi.advanceTimersByTime(10_000));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Retry dictionary' })));
  expect(screen.getByText('To lessen severity.')).toBeInTheDocument();
  await act(async () => rejectOld(new Error('Old request failed late')));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  const otherEntry = { ...entry, id: 'other', term: 'another' };
  render(<MemoryRouter><DictionarySenses entry={otherEntry} /></MemoryRouter>);
  await act(async () => {});
  expect(fetcher).toHaveBeenCalledTimes(3);
});
test("dictionary reports deduplicated credits to the parent and explicit study preserves the detail origin", async () => {
  const { entry, save } = fixture();
  const sources = vi.fn();
  vi.stubGlobal(
    "fetch",
    dictionaryFetch([
              sourceSense,
              {
                ...sourceSense,
                id: "wiki:2",
                pos: " VERB ",
                definition: " To lessen severity. ",
              },
              {
                ...sourceSense,
                id: "same",
                definition: entry.senses[0].definition,
                pos: entry.senses[0].pos,
              },
            ]),
  );
  render(
    <MemoryRouter
      initialEntries={[
        "/vocabulary/entry/original?returnTo=%2Fvocabulary%2Fwords%3Fsearch%3Dmit",
      ]}
    >
      <DictionarySenses entry={entry} onSources={sources} />
      <Route />
    </MemoryRouter>,
  );
  expect(await screen.findByText("To lessen severity.")).toBeInTheDocument();
  await waitFor(() => expect(sources).toHaveBeenLastCalledWith([sourceSense]));
  expect(
    screen.queryByText(/English Wiktionary contributors/),
  ).not.toBeInTheDocument();
  await userEvent.setup().click(screen.getByText(/Other dictionary meanings/));
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Practise this sense" }));
  expect(
    save.mock.calls[0][0].vocabulary[0].senses.some(
      (sense: VocabularySense) => sense.license === "CC-BY-SA-4.0",
    ),
  ).toBe(true);
  expect(save.mock.calls[0][0].vocabularyEvidence).toHaveLength(0);
  const route = await screen.findByText(/^\/vocabulary\/review\?/);
  const url = new URL(route.textContent!, "https://test.test");
  expect(url.searchParams.get("returnTo")).toBe(
    "/vocabulary/entry/original?returnTo=%2Fvocabulary%2Fwords%3Fsearch%3Dmit",
  );
  expect(url.searchParams.get("senseId")).toBe(sourceSense.id);
});
test("loading is distinct from empty and failed index requests are retried", async () => {
  const { entry } = fixture();
  let finish!: (value: { ok: boolean; json?: () => Promise<unknown> }) => void;
  const fetchMock = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ ok: true, json: async () => ({}) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ entries: [] }) });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <MemoryRouter>
      <DictionarySenses entry={entry} />
    </MemoryRouter>,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Loading dictionary");
  expect(
    screen.queryByText("No additional dictionary senses available."),
  ).not.toBeInTheDocument();
  finish({ ok: false });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Dictionary could not be loaded",
  );
  await userEvent.setup().click(screen.getByText(/Other dictionary meanings/));
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Retry dictionary" }));
  expect(
    await screen.findByText("No additional dictionary senses available."),
  ).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
test("failed manual save leaves the sense and offers a repeat attempt", async () => {
  const { entry, save } = fixture();
  save.mockResolvedValueOnce(false);
  vi.stubGlobal(
    "fetch",
    dictionaryFetch(),
  );
  render(
    <MemoryRouter>
      <DictionarySenses entry={entry} />
    </MemoryRouter>,
  );
  await screen.findByText("To lessen severity.");
  await userEvent.setup().click(screen.getByText(/Other dictionary meanings/));
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Practise this sense" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not be saved",
  );
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Practise this sense" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
});

test("exclusions update without reloading the term and relation fragments are not examples", async () => {
  const { entry } = fixture();
  const relationSense = {
    ...sourceSense,
    example: "Meronym: [[stock animal]]",
    usage: "usually",
  };
  const fetchMock = dictionaryFetch([relationSense]);
  vi.stubGlobal("fetch", fetchMock);
  const view = render(
    <MemoryRouter>
      <DictionarySenses entry={entry} />
    </MemoryRouter>,
  );
  expect(await screen.findByText("stock animal")).toBeInTheDocument();
  expect(screen.queryByText("usually")).not.toBeInTheDocument();
  expect(screen.getByText("stock animal").closest("blockquote")).toBe(null);
  expect(screen.getByText("Other dictionary meanings (1)")).toBeInTheDocument();
  view.rerender(
    <MemoryRouter>
      <DictionarySenses entry={entry} excludeSenses={[sourceSense]} />
    </MemoryRouter>,
  );
  expect(screen.queryByText("To lessen severity.")).not.toBeInTheDocument();
  expect(screen.queryByText(/Other dictionary meanings/)).not.toBeInTheDocument();
  view.rerender(
    <MemoryRouter>
      <DictionarySenses entry={entry} excludeSenses={[]} />
    </MemoryRouter>,
  );
  expect(screen.getByText("Other dictionary meanings (1)")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("a late dictionary response cannot replace the new term", async () => {
  const { entry } = fixture();
  let finish!: (value: { ok: boolean; json?: () => Promise<unknown> }) => void;
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ mitigate: "aa.json", core: "bb.json" }),
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          senses: [
            {
              ...sourceSense,
              id: "core:1",
              definition: "The centre of something.",
            },
          ],
        }),
      }),
  );
  const view = render(
    <MemoryRouter>
      <DictionarySenses entry={entry} />
    </MemoryRouter>,
  );
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  view.rerender(
    <MemoryRouter>
      <DictionarySenses entry={{ ...entry, id: "core", term: "core" }} />
    </MemoryRouter>,
  );
  expect(
    await screen.findByText("The centre of something."),
  ).toBeInTheDocument();
  finish({ ok: true, json: async () => ({ senses: [sourceSense] }) });
  await waitFor(() =>
    expect(screen.queryByText("To lessen severity.")).not.toBeInTheDocument(),
  );
});

test("a save completed after changing term does not navigate away from the new detail", async () => {
  const { entry, save } = fixture();
  let finish!: (value: boolean) => void;
  save.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal(
    "fetch",
    dictionaryFetch(),
  );
  const view = render(
    <MemoryRouter initialEntries={["/vocabulary/entry/original"]}>
      <DictionarySenses entry={entry} />
      <Route />
    </MemoryRouter>,
  );
  await screen.findByText("To lessen severity.");
  await userEvent.setup().click(screen.getByText(/Other dictionary meanings/));
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Practise this sense" }));
  view.rerender(
    <MemoryRouter initialEntries={["/vocabulary/entry/original"]}>
      <DictionarySenses entry={{ ...entry, id: "core", term: "core" }} />
      <Route />
    </MemoryRouter>,
  );
  finish(true);
  await waitFor(() =>
    expect(screen.getByText("/vocabulary/entry/original")).toBeInTheDocument(),
  );
});

test('an abbreviated dictionary word class does not repeat a curated meaning that is already shown', async () => {
  // Regression: the "audio" adjective was listed twice because "adj" and "adjective" were compared as different classes.
  const { entry } = fixture();
  const shown = { ...sourceSense, id: 'curated:audio:adjective', pos: 'adjective', definition: 'Focused on audible sound, as opposed to sight.' };
  const duplicate = { ...sourceSense, id: 'kaikki:audio-adj', pos: 'adj', definition: 'Focused on audible sound, as opposed to sight.' };
  const noun = { ...sourceSense, id: 'kaikki:audio-noun', pos: 'noun', definition: 'Sound, or a sound signal.' };
  const phrase = { ...sourceSense, id: 'kaikki:phrase', pos: 'prep_phrase', definition: 'In the direction of something.' };
  vi.stubGlobal('fetch', dictionaryFetch([duplicate, noun, phrase]));
  render(<MemoryRouter><DictionarySenses entry={entry} excludeSenses={[shown]} /></MemoryRouter>);
  await screen.findByText(noun.definition);
  fireEvent.click(screen.getByText(/Other dictionary meanings/));
  expect(screen.getByText('Other dictionary meanings (2)')).toBeInTheDocument();
  expect(screen.queryByText(duplicate.definition)).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Adjective' })).not.toBeInTheDocument();
  // Word classes are labelled in learner-facing English, never as raw source codes.
  expect(screen.getByRole('heading', { name: 'Prepositional phrase' })).toBeInTheDocument();
  expect(screen.queryByText('prep_phrase')).not.toBeInTheDocument();
});

test('dictionary search finds a retained relation beside the new sentence without changing the entry', async () => {
  const { entry, save } = priorityFixture('deck');
  render(<MemoryRouter initialEntries={['/?meanings=all']}><DictionarySenses entry={entry} excludeSenses={[]} /></MemoryRouter>);
  const search = await screen.findByRole('searchbox', { name: 'Search dictionary meanings' });
  fireEvent.change(search, { target: { value: 'watercraft' } });
  const definition = screen.getByText('A horizontal platform forming a floor on a ship or boat.');
  const section = within(definition.closest('section')!);
  const sentence = section.getByText((_, node) => node?.tagName === 'BLOCKQUOTE' && node.textContent!.includes('A wave swept over the deck'));
  expect(sentence.querySelector('mark')).toHaveTextContent('deck');
  fireEvent.click(section.getByText('Usage and meaning notes'));
  expect(section.getByRole('heading', { name: 'Holonyms' })).toBeVisible();
  expect(section.getByText('watercraft · vessel')).toBeVisible();
  expect(section.getByRole('button', { name: 'Practise this sense' })).toBeVisible();
  expect(save).not.toHaveBeenCalled();
});

test.each(['drink', 'take'])('the %s phrase directory is visible for reading only', async term => {
  const { entry, save } = priorityFixture(term);
  render(<MemoryRouter initialEntries={['/?meanings=all']}><DictionarySenses entry={entry} excludeSenses={[]} /></MemoryRouter>);
  const heading = await screen.findByText('A guide to phrases formed with ' + term + '.');
  const section = within(heading.closest('section')!);
  expect(section.getByText('Usage reference')).toBeVisible();
  expect(section.getByText('Reading note')).toBeVisible();
  expect(section.getByRole('heading', { name: 'Related phrases' })).toBeVisible();
  expect(section.queryByRole('button', { name: 'Practise this sense' })).not.toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
});
