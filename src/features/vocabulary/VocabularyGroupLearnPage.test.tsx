import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { loadVocabularySenseDiagrams } from '../../domain/vocabulary/senseDiagrams';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import { VocabularyGroupLearnPage } from './VocabularyGroupLearnPage';
import { buildLearningBatch } from '../../domain/vocabulary/learningBatch';
import { resolveVocabularyLearningContext } from '../../domain/vocabulary/context';
import { getVocabularyVisualPresentation } from '../../domain/vocabulary/visualPresentation';
import { vocabularySessionDrafts } from '../../storage/vocabularySessionDrafts';
import type { VocabularyEntry, VocabularyState, VocabularyStore } from '../../domain/vocabulary/types';
import type { VocabularySessionRecord } from '../../domain/vocabulary/session';
import { cloneVocabularyCatalogData, ensureVocabularyTeachingRegistered, type VocabularyCatalogData } from '../../../tests/helpers/vocabDataCache';
ensureVocabularyTeachingRegistered();

type TestGroupLearnState = VocabularyStore & {
  settings: Record<string, unknown>;
  plans: Array<Record<string, unknown> & { target?: Record<string, unknown> & { cards?: unknown }; meaningUpdates?: Array<{ before: unknown; after: unknown }> }>;
};
type TestGroupLearnFb = {
  state: TestGroupLearnState;
  stateRef: { current: TestGroupLearnState };
  loadVocabularyCatalog: ReturnType<typeof vi.fn>;
  saveVocabularyLearning: ReturnType<typeof vi.fn>;
  mutatePlans?: ReturnType<typeof vi.fn>;
  ensurePlanningRows?: ReturnType<typeof vi.fn>;
  vocabularyCatalogRevision?: number;
};

function requireCatalogEntry(catalog: VocabularyCatalogData, predicate: (entry: VocabularyCatalogData['entries'][number]) => boolean, label: string): VocabularyEntry {
  const found = catalog.entries.find(predicate);
  if (!found) throw new Error(`Missing catalog entry: ${label}`);
  return { createdAt: '', updatedAt: '', ...found };
}

const mocks = vi.hoisted(() => ({ fb: null as unknown as TestGroupLearnFb, owner: 'account-one' as string | null, onCardReady: undefined as (() => void) | undefined }));
beforeAll(() => loadVocabularySenseDiagrams());
vi.mock('../../context/FieldbookContext', () => ({ useFieldbook: () => mocks.fb }));
vi.mock('../../storage/remote', () => ({ accountId: () => mocks.owner }));
vi.mock('./VocabularyNav', () => ({ VocabularyNavigation: () => <nav>Vocabulary</nav> }));
vi.mock('./playback', () => ({ createVocabularyPlayback: () => ({ stop: vi.fn(), play: vi.fn(async () => ({ ok: true, source: 'speech' })) }) }));
vi.mock('./Pronunciation', async () => {
  const { useEffect } = await import('react');
  return { Pronunciation: ({ entry }: { entry: VocabularyEntry }) => {
    useEffect(() => {
      // The child sees the committed card before the page's passive effects run.
      const onReady = mocks.onCardReady;
      mocks.onCardReady = undefined;
      onReady?.();
    }, []);
    return <button>Play {entry.term}</button>;
  } };
});
const original = structuredClone(VOCABULARY_CATALOG);

test('a learning card offers one detail link retaining its exact meaning and return route', async () => {
  mount();
  await screen.findByRole('heading', { name: 'Word 1' });
  const url = new URL(screen.getByRole('link', { name: 'Word details' }).getAttribute('href')!, 'https://local.test');
  expect(url.pathname).toBe('/vocabulary/entry/word-1');
  expect(url.searchParams.get('senseId')).toBe('sense-1');
  expect(url.searchParams.get('returnTo')).toContain('/learn?');
  expect(screen.queryByRole('link', { name: 'Browse all meanings' })).not.toBeInTheDocument();
  expect(screen.queryByText('This card shows one selected meaning.')).not.toBeInTheDocument();
});

test('an older frozen shed batch teaches its assigned meaning without creating a second batch', async () => {
  const released = cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG, released);
  const entry = requireCatalogEntry(released, (row) => row.term === 'shed', 'shed');
  const member = released.memberships.find((row) => row.entryId === entry.id && row.bookId === 'ielts-vocabulary');
  if (!member) throw new Error('Missing membership for shed');
  const previous = entry.senses.find((sense) => sense.pos === 'verb');
  if (!previous) throw new Error('Missing verb sense for shed');
  const cards = [{ entryId: entry.id, senseId: previous.id }];
  const before = structuredClone(mocks.fb.state);
  mount(`/vocabulary/wordbooks/${member.bookId}/groups/${member.unitId}/learn?word=${entry.id}&selectedEntryIds=${encodeURIComponent(JSON.stringify([entry.id]))}&batch=0&batchSize=10&batchCards=${encodeURIComponent(JSON.stringify(cards))}`);
  await screen.findByRole('heading', { name: 'shed' });
  expect(within(document.getElementById('learning-meaning')!).getByText(previous.definition)).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Current recommended meaning' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Learn the recommended meaning' })).not.toBeInTheDocument();
  const assessment = new URL(screen.getByRole('link', { name: /^Start / }).getAttribute('href')!, 'https://local.test');
  expect(JSON.parse(assessment.searchParams.get('batchCards')!)).toEqual(cards);
  expect(mocks.fb.state).toEqual(before);
});

function legacyTravelBatch() {
  const released = cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG, released);
  const bookId = 'ielts-vocabulary';
  const unitId = 'ielts-vocabulary-chapter-14-group-01';
  const entries = ['jet', 'flight', 'pilot'].map(term => requireCatalogEntry(released, (row) => row.term === term, term));
  const cards = entries.map(entry => ({ entryId: entry.id, senseId: entry.senses[0].id }));
  mocks.fb.state.settings.vocabulary = { mode: 'definition' };
  return { entries, cards, bookId, unitId, url: `/vocabulary/wordbooks/${bookId}/groups/${unitId}/learn` };
}

test('an old unassigned learning link uses the travel meanings in cards, list, details and assessment', async () => {
  const { entries, cards, bookId, unitId, url } = legacyTravelBatch();
  const query = new URLSearchParams({ word: entries[0].id, selectedEntryIds: JSON.stringify(entries.map(entry => entry.id)), batch: '0', batchSize: '3', batchCards: JSON.stringify(cards) });
  const before = structuredClone(mocks.fb.state);
  mount(`${url}?${query}`);
  await screen.findByRole('heading', { name: 'jet' });
  expect(screen.getByText('An airplane powered by jet engines.')).toBeVisible();
  expect(screen.getByText((_, node) => node?.matches('.vocabulary-learning-example p') === true && node.textContent === 'The passenger jet landed safely in heavy rain.')).toBeVisible();
  const detail = new URL(screen.getByRole('link', { name: 'Word details' }).getAttribute('href')!, 'https://local.test');
  const expected = entries.map(entry => ({ entryId: entry.id, senseId: resolveVocabularyLearningContext(entry, { bookId, unitId }).sense!.id }));
  expect(detail.searchParams.get('senseId')).toBe(expected[0].senseId);
  await userEvent.click(screen.getByRole('button', { name: 'List' }));
  const list = within(screen.getByRole('region', { name: 'Batch word list' }));
  expect(list.getByText('A journey made by an aircraft.')).toBeVisible();
  expect(list.getByText('A person who operates the controls of an aircraft.')).toBeVisible();
  const assessment = new URL(screen.getByRole('link', { name: 'Start meaning recall · 3 words' }).getAttribute('href')!, 'https://local.test');
  expect(JSON.parse(assessment.searchParams.get('batchCards')!)).toEqual(expected);
  expect(mocks.fb.state).toEqual(before);
});

test('a direct dictionary choice stays assigned when navigating a corrected free batch', async () => {
  const { entries, cards, url } = legacyTravelBatch();
  const query = new URLSearchParams({ word: entries[0].id, sense: cards[0].senseId, selectedEntryIds: JSON.stringify(entries.map(entry => entry.id)), batch: '0', batchSize: '3', batchCards: JSON.stringify(cards) });
  mount(`${url}?${query}`);
  await screen.findByRole('heading', { name: 'jet' });
  expect(screen.getByText(entries[0].senses[0].definition)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Next word' }));
  await screen.findByRole('heading', { name: 'flight' });
  expect(screen.getByText('A journey made by an aircraft.')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Previous word' }));
  expect(screen.getByText(entries[0].senses[0].definition)).toBeVisible();
});

test('a planned travel batch can adopt the syllabus even when an old dictionary sense is unavailable', async () => {
  const { entries, cards, bookId, unitId, url } = legacyTravelBatch();
  const group = { bookId, unitId };
  const flyer = entries[1];
  const teaching = resolveVocabularyLearningContext(flyer, group).sense!;
  Object.assign(VOCABULARY_CATALOG, {
    entries: VOCABULARY_CATALOG.entries.map(entry => entry.id === flyer.id ? { ...entry, senses: [teaching] } : entry),
  });
  const target = { type: 'vocabulary', mode: 'learning-batch', assessmentMode: 'definition', selectionPolicy: 'exact', ...group, batchIndex: 0, batchSize: 3, cards };
  mocks.fb.state.plans = [{ id: 'travel-task', kind: 'vocabulary', status: 'in_progress', target }];
  vi.spyOn(vocabularySessionDrafts, 'list').mockResolvedValue([]);
  mocks.fb.mutatePlans = vi.fn(async (mutate: (next: TestGroupLearnState) => void) => {
    const next = structuredClone(mocks.fb.state);
    mutate(next);
    mocks.fb.state = next;
    mocks.fb.stateRef.current = next;
    return true;
  });

  mount(`${url}?planId=travel-task&word=${flyer.id}`);
  await screen.findByRole('heading', { name: 'flight' });
  expect(screen.getByText('A journey made by an aircraft.')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Update batch meanings' }));
  const assessment = new URL((await screen.findByRole('link', { name: 'Start meaning recall · 3 words' })).getAttribute('href')!, 'https://local.test');
  expect(assessment.searchParams.get('planId')).toBe('travel-task');
  expect(JSON.parse(assessment.searchParams.get('batchCards')!)).toEqual(entries.map(entry => ({ entryId: entry.id, senseId: resolveVocabularyLearningContext(entry, group).sense!.id })));
  expect(mocks.fb.state.plans[0].meaningUpdates![0].before).toEqual(cards);
});

test('reopening a travel learning batch with saved assessment history teaches the current group example', async () => {
  const { entries, cards, bookId, unitId, url } = legacyTravelBatch();
  const target = { type:'vocabulary', mode:'learning-batch', assessmentMode:'definition', selectionPolicy:'exact', bookId, unitId, batchIndex:0, batchSize:3, cards };
  mocks.fb.state.plans = [{ id:'past-travel', kind:'vocabulary', status:'in_progress', target }];
  mocks.fb.state.vocabularySessions = [{ id:'saved', planId:'past-travel', status:'submitted', mode:'definition', filter:{}, results:[] } as unknown as VocabularySessionRecord];
  mount(`${url}?planId=past-travel&word=${entries[1].id}`);
  await screen.findByRole('heading', { name:'flight' });
  expect(screen.getByText((_, node) => node?.matches('.vocabulary-learning-example p') === true && node.textContent === 'Our flight to London leaves at nine.')).toBeVisible();
  expect(screen.queryByRole('button', { name:'Update batch meanings' })).not.toBeInTheDocument();
  expect(mocks.fb.state.plans[0].target!.cards).toEqual(cards);
});
test('planned learning has one assigned test and keeps optional group practice separate', async () => {
  const batch=buildLearningBatch(mocks.fb.state,'book','group',0,10,'definition');
  mocks.fb.state.plans=[{id:'planned',kind:'vocabulary',status:'in_progress',target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'definition',...batch.selection,cards:batch.selection.cards}}];
  mount(`/vocabulary/wordbooks/book/groups/group/learn?planId=planned`);
  const link=await screen.findByRole('link',{name:'Start meaning recall · 10 words'});
  const url=new URL(link.getAttribute('href')!,'http://local.test');
  expect(url.searchParams.get('planId')).toBe('planned');
  expect(JSON.parse(url.searchParams.get('batchCards')!)).toEqual(batch.selection.cards);
  expect(screen.queryByRole('combobox',{name:'Test type'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Other practice'));
  const other = screen.getByRole('link', {name:'Meaning recall · 12 words'});
  expect(new URL(other.getAttribute('href')!,'http://local.test').searchParams.has('planId')).toBe(false);
  expect(screen.getByRole('link',{name:'Start meaning recall · 10 words'})).toHaveAttribute('href',link.getAttribute('href'));
});

const path = '/vocabulary/wordbooks/book/groups/group/learn';
function legacyImposePlan() {
  const released = cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG, released);
  const entry = requireCatalogEntry(released, (row) => row.term === 'impose', 'impose');
  const member = released.memberships.find((row) => row.entryId === entry.id && row.bookId === 'ielts-vocabulary');
  if (!member) throw new Error('Missing membership for impose');
  // A saved catalog snapshot and task from before the modern learning default.
  mocks.fb.state.vocabulary = [structuredClone(entry)];
  const cards = [{ entryId: entry.id, senseId: entry.senses[0].id }];
  mocks.fb.state.plans = [{ id: 'legacy-impose', kind: 'vocabulary', status: 'in_progress', target: { type: 'vocabulary', mode: 'learning-batch', assessmentMode: 'definition', selectionPolicy: 'exact', bookId: member.bookId, unitId: member.unitId, batchIndex: 0, batchSize: 10, cards } }];
  return { entry, member, cards, url: `/vocabulary/wordbooks/${member.bookId}/groups/${member.unitId}/learn?planId=legacy-impose` };
}

test('a frozen meaning without an explicit syllabus correction keeps its assessment identity', async () => {
  const { entry, cards, url } = legacyImposePlan();
  const before = structuredClone(mocks.fb.state);
  mount(url);
  await screen.findByRole('heading', { name: 'impose' });
  expect(screen.queryByRole('button', {name:'Update batch meanings'})).not.toBeInTheDocument();
  expect(within(document.getElementById('learning-meaning')!).getByText(entry.senses[0].definition)).toBeInTheDocument();
  expect(screen.getByText(entry.senses[0].example)).toBeInTheDocument();
  const assessment = new URL(screen.getByRole('link', { name: 'Start meaning recall · 1 word' }).getAttribute('href')!, 'https://local.test');
  expect(assessment.searchParams.get('planId')).toBe('legacy-impose');
  expect(JSON.parse(assessment.searchParams.get('batchCards')!)).toEqual(cards);
  expect(screen.getByRole('link', { name: 'Word details' })).toHaveAttribute('href', expect.stringContaining(`senseId=${encodeURIComponent(cards[0].senseId)}`));
  expect(mocks.fb.state).toEqual(before);
});

function legacyEscalatorPlan() {
  const released = cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG, released);
  const entry = requireCatalogEntry(released, (row) => row.term === 'escalator', 'escalator');
  const member = released.memberships.find((row) => row.entryId === entry.id && row.bookId === 'ielts-vocabulary');
  if (!member) throw new Error('Missing membership for escalator');
  const members = [member, ...released.memberships.filter((row) => row.bookId === member.bookId && row.unitId === member.unitId && row.entryId !== entry.id)].slice(0,10);
  const entries = members.map((row) => requireCatalogEntry(released, (e) => e.id === row.entryId, row.entryId));
  const cards = entries.map((e) => ({entryId:e.id,senseId:e.senses[0].id}));
  mocks.fb.state.vocabulary = structuredClone(entries);
  mocks.fb.state.plans = [{id:'legacy-escalator',kind:'vocabulary',status:'in_progress',target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'dictation',selectionPolicy:'exact',bookId:member.bookId,unitId:member.unitId,batchIndex:0,batchSize:10,cards}}];
  return {entry,member,cards,url:`/vocabulary/wordbooks/${member.bookId}/groups/${member.unitId}/learn?planId=legacy-escalator&word=${entry.id}`};
}

test('updating legacy escalator meanings keeps all ten words and persists the same assessment mode and task', async () => {
  const {entry,member,cards,url} = legacyEscalatorPlan();
  const before = structuredClone(mocks.fb.state);
  vi.spyOn(vocabularySessionDrafts,'list').mockResolvedValue([]);
  mocks.fb.mutatePlans = vi.fn(async (mutate: (next: TestGroupLearnState) => void | Promise<void>) => {
    const next = structuredClone(mocks.fb.state);
    await mutate(next);
    mocks.fb.state = next; mocks.fb.stateRef.current = next;
    return true;
  });
  mount(url);
  await screen.findByText('A moving staircase that carries people between levels.');
  expect(screen.queryByText('Anything that escalates.')).not.toBeInTheDocument();
  expect(screen.queryByRole('link',{name:'Start dictation · 10 words'})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button',{name:'Update batch meanings'}));
  const quiz = new URL((await screen.findByRole('link',{name:'Start dictation · 10 words'})).getAttribute('href')!,'https://local.test');
  const updated = JSON.parse(quiz.searchParams.get('batchCards')!) as Array<{ entryId: string; senseId: string }>;
  expect(updated.map((row) => row.entryId)).toEqual(cards.map((row) => row.entryId));
  expect(updated[0].senseId).toBe(resolveVocabularyLearningContext(entry,member).sense!.id);
  expect(quiz.searchParams.get('planId')).toBe('legacy-escalator');
  expect(mocks.fb.state.plans[0].meaningUpdates![0]).toMatchObject({before:cards,after:updated});
  expect(mocks.fb.state.vocabulary).toEqual(before.vocabulary);
  expect(mocks.fb.state.vocabularySessions).toEqual(before.vocabularySessions);
  expect(mocks.fb.state.vocabularyEvidence).toEqual(before.vocabularyEvidence);
  expect(screen.getByRole('link',{name:'Word details'})).toHaveAttribute('href',expect.stringContaining(encodeURIComponent(updated[0].senseId)));
});

test.each(['save failure','saved draft','account switch'])('a meaning update protects the existing task on %s', async scenario => {
  const {url} = legacyEscalatorPlan();
  const before = structuredClone(mocks.fb.state);
  vi.spyOn(vocabularySessionDrafts,'list').mockImplementation(async () => {
    if (scenario === 'account switch') mocks.owner = 'account-two';
    return scenario === 'saved draft' ? [{session:{planId:'legacy-escalator',status:'paused'}}] as unknown as Awaited<ReturnType<typeof vocabularySessionDrafts.list>> : [];
  });
  mocks.fb.mutatePlans = vi.fn(async () => false);
  mount(url);
  await screen.findByRole('button',{name:'Update batch meanings'});
  await userEvent.click(screen.getByRole('button',{name:'Update batch meanings'}));
  if (scenario !== 'account switch') await screen.findByRole('alert');
  if (scenario !== 'save failure') expect(mocks.fb.mutatePlans).not.toHaveBeenCalled();
  expect(mocks.fb.state).toEqual(before);
  expect(screen.queryByRole('link',{name:'Start dictation · 10 words'})).not.toBeInTheDocument();
});

test.each(['completed','submitted'])('a %s legacy task displays current teaching without rewriting its historical meanings', async scenario => {
  const {url} = legacyEscalatorPlan();
  if (scenario === 'completed') mocks.fb.state.plans[0].status = 'completed';
  else mocks.fb.state.vocabularySessions = [{id:'record',planId:'legacy-escalator',status:'submitted',mode:'dictation'} as unknown as VocabularySessionRecord];
  const before = structuredClone(mocks.fb.state);
  mount(url);
  await screen.findByRole('heading',{name:'escalator'});
  expect(within(document.getElementById('learning-meaning')!).getByText('A moving staircase that carries people between levels.')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Update batch meanings'})).not.toBeInTheDocument();
  expect(mocks.fb.state).toEqual(before);
});

test.each(['porch', 'hut', 'nursery', 'impose'])('existing direct %s meaning links load the exact curriculum definition and assessment', async term => {
  const released = cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG, released);
  const entry = requireCatalogEntry(released, (row) => row.term === term, term);
  const member = released.memberships.find((row) => row.entryId === entry.id && row.bookId === 'ielts-vocabulary');
  if (!member) throw new Error(`Missing membership for ${term}`);
  const meaning = resolveVocabularyLearningContext(entry, member).sense!;
  const cards = [{entryId:entry.id,senseId:meaning.id}];
  mocks.fb.state.settings.vocabulary = { mode:'definition',autoPlay:false };
  const before = structuredClone(mocks.fb.state);
  const query = new URLSearchParams({word:entry.id,sense:meaning.id,batch:'0',batchSize:'1',batchCards:JSON.stringify(cards),selectedEntryIds:JSON.stringify([entry.id])});
  mount(`/vocabulary/wordbooks/${member.bookId}/groups/${member.unitId}/learn?${query}`);
  await screen.findByRole('heading',{name:term});
  expect(screen.getByText(meaning.definition)).toBeVisible();
  expect(screen.queryByText('Definition not available yet')).not.toBeInTheDocument();
  const quiz = new URL(screen.getByRole('link',{name:'Start meaning recall · 1 word'}).getAttribute('href')!,'https://local.test');
  expect(JSON.parse(quiz.searchParams.get('batchCards')!)).toEqual(cards);
  expect(quiz.searchParams.has('planId')).toBe(false);
  expect(mocks.fb.state).toEqual(before);
});

test('exact planned learning browses only its frozen words and retains the original task batch when navigating', async () => {
  const cards=[{entryId:'word-11',senseId:'sense-11'},{entryId:'word-3',senseId:'sense-3'},{entryId:'word-1',senseId:'sense-1'}];
  mocks.fb.state.plans=[{id:'exact-plan',kind:'vocabulary',status:'in_progress',target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'definition',selectionPolicy:'exact',bookId:'book',unitId:'group',batchIndex:1,batchSize:10,cards}}];
  const plannedEntry=VOCABULARY_CATALOG.entries.find(entry=>entry.id==='word-11')!;
  plannedEntry.senses.push({...plannedEntry.senses[0],id:'other-sense-11',definition:'Another unplanned meaning.'});
  mocks.fb.state.vocabularySessions=[{id:'prior-subset',status:'submitted',mode:'definition',selection:{kind:'learning-batch',bookId:'book',unitId:'group',batchIndex:1,batchSize:10,cards},results:cards.map(ref=>({...ref,response:'answer'}))} as unknown as VocabularySessionRecord];
  mount(`${path}?planId=exact-plan&batch=1&batchSize=10&sense=other-sense-11&selectedEntryIds=${encodeURIComponent(JSON.stringify(['word-2']))}`);
  await screen.findByRole('heading',{name:'Word 11'});
  expect(screen.getByText('Meaning 11')).toBeInTheDocument();
  expect(screen.getByLabelText('Group progress')).toHaveTextContent('Assessment in progress');
  fireEvent.click(screen.getByRole('button',{name:'Next word'}));
  await screen.findByRole('heading',{name:'Word 3'});
  fireEvent.click(screen.getByRole('button',{name:'Next word'}));
  await screen.findByRole('heading',{name:'Word 1'});
  const route=new URL(screen.getByLabelText('Route').textContent!,'https://local.test');
  expect(route.searchParams.get('planId')).toBe('exact-plan');
  expect(route.searchParams.get('batch')).toBe('1');
  expect(route.searchParams.get('batchSize')).toBe('10');
  const assessment=new URL(screen.getByRole('link',{name:'Start meaning recall · 3 words'}).getAttribute('href')!,'https://local.test');
  expect(assessment.searchParams.get('planId')).toBe('exact-plan');
  expect(assessment.searchParams.get('batch')).toBe('1');
  expect(assessment.searchParams.get('batchSize')).toBe('10');
  expect(JSON.parse(assessment.searchParams.get('batchCards')!)).toEqual(cards);
  expect(screen.getByRole('button',{name:'Next word'})).toBeDisabled();
  expect(screen.getByText('Other practice')).toBeInTheDocument();
});

test('returning to a completed exact task retains its words, order and meanings without binding a new assessment', async () => {
  const cards = [11, 3, 1].map(index => ({entryId:`word-${index}`,senseId:`sense-${index}`}));
  mocks.fb.state.plans = [{id:'finished-batch',kind:'vocabulary',status:'completed',target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'dictation',selectionPolicy:'exact',bookId:'book',unitId:'group',batchIndex:2,batchSize:10,cards}}];
  mocks.fb.state.wordbookProgress = [{bookId:'book',unitId:'group',learning:{viewedEntryIds:['word-11','word-3','word-1','word-2'],currentEntryId:'word-1'}} as unknown as VocabularyStore['wordbookProgress'][number]];
  const before = structuredClone(mocks.fb.state);
  const route = `${path}?planId=finished-batch&word=word-1&batch=2&batchSize=10`;
  const view = mount(route);
  await screen.findByRole('heading', {name:'Word 1'});
  expect(screen.getByLabelText('Group progress')).toHaveTextContent('Viewed 3 / 3');
  expect(screen.getByText('Task assessment complete')).toBeInTheDocument();
  expect(screen.getByText('Word 3 of 3')).toBeInTheDocument();
  expect(screen.queryByRole('group', {name:'Learning batches'})).not.toBeInTheDocument();
  const quiz = new URL(screen.getByRole('link', {name:'Start dictation · 3 words'}).getAttribute('href')!, 'https://local.test');
  expect(JSON.parse(quiz.searchParams.get('batchCards')!)).toEqual(cards);
  expect(quiz.searchParams.get('batch')).toBe('2');
  expect(quiz.searchParams.has('planId')).toBe(false);
  fireEvent.click(screen.getByRole('button', {name:'Previous word'}));
  await screen.findByRole('heading', {name:'Word 3'});
  expect(screen.getByText('Meaning 3')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name:'Previous word'}));
  await screen.findByRole('heading', {name:'Word 11'});
  expect(screen.getByRole('button', {name:'Previous word'})).toBeDisabled();
  view.unmount();
  mount(`${path}?planId=finished-batch`);
  await screen.findByRole('heading', {name:'Word 1'});
  expect(screen.getByText('Word 3 of 3')).toBeInTheDocument();
  expect(mocks.fb.state).toEqual(before);
});

test('a refreshed completed task waits for its historical row and never displays the whole group', async () => {
  let restore!: () => void;
  const cards = [11, 3, 1].map(index => ({entryId:`word-${index}`,senseId:`sense-${index}`}));
  mocks.fb.ensurePlanningRows = vi.fn(() => new Promise<void>(resolve => { restore = resolve; }));
  const route = `${path}?planId=historical`;
  const view = mount(route);
  await waitFor(() => expect(mocks.fb.ensurePlanningRows).toHaveBeenCalledWith(['historical']));
  expect(screen.getByText('Restoring your learning batch…')).toBeInTheDocument();
  expect(screen.queryByRole('article', {name:'Current learning word'})).not.toBeInTheDocument();
  await act(async () => {
    mocks.fb.state.plans = [{id:'historical',kind:'vocabulary',status:'completed',target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'dictation',selectionPolicy:'exact',bookId:'book',unitId:'group',batchIndex:2,batchSize:10,cards}}];
    restore();
  });
  view.rerender(<MemoryRouter initialEntries={[route]}><Routes><Route path="/vocabulary/wordbooks/:bookId/groups/:unitId/learn" element={<VocabularyGroupLearnPage/>}/></Routes><Location/></MemoryRouter>);
  await screen.findByRole('heading', {name:'Word 11'});
  expect(screen.getByText('Word 1 of 3')).toBeInTheDocument();
  expect(screen.queryByRole('group', {name:'Learning batches'})).not.toBeInTheDocument();
});

test('an unavailable task fails visibly and can retry without broadening the word selection', async () => {
  mocks.fb.ensurePlanningRows = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
  mount(`${path}?planId=missing`);
  await screen.findByText(/This learning task could not be restored/);
  expect(screen.queryByRole('article', {name:'Current learning word'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name:'Retry group'}));
  await waitFor(() => expect(mocks.fb.ensurePlanningRows).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('article', {name:'Current learning word'})).not.toBeInTheDocument();
});

test('saving an exact task position retains viewed words outside that task', async () => {
  mocks.fb.state.plans = [{id:'subset',kind:'vocabulary',status:'in_progress',target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'dictation',selectionPolicy:'exact',bookId:'book',unitId:'group',batchIndex:0,batchSize:10,cards:[{entryId:'word-11',senseId:'sense-11'},{entryId:'word-3',senseId:'sense-3'}]}}];
  mocks.fb.state.wordbookProgress = [{bookId:'book',unitId:'group',learning:{viewedEntryIds:['word-2'],currentEntryId:'word-2'}} as unknown as VocabularyStore['wordbookProgress'][number]];
  mount(`${path}?planId=subset`);
  await screen.findByRole('heading', {name:'Word 11'});
  fireEvent.click(screen.getByRole('button', {name:'Mark viewed & next'}));
  fireEvent(document, new Event('visibilitychange'));
  fireEvent(window, new Event('pagehide'));
  await waitFor(() => expect(mocks.fb.saveVocabularyLearning).toHaveBeenCalled());
  expect(mocks.fb.saveVocabularyLearning.mock.calls.at(-1)?.[2].viewedEntryIds).toEqual(['word-2','word-11']);
});
function entry(index: number) {
  return { id:`word-${index}`, term:`Word ${index}`, category:'word', meaning:`Meaning ${index}`, example:`Example ${index}.`, tags:[], sources:[{type:'wordbook',id:`source-${index}`,bookId:'book',unitId:'group'}], senses:[{id:`sense-${index}`,definition:`Meaning ${index}`,example:index===1?'Meronym: stock animal':`Example ${index}.`,pos:'noun',collocations:['reliable phrase']}], createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z' };
}
beforeEach(() => {
  mocks.owner='account-one';
  mocks.onCardReady=undefined;
  const entries=Array.from({length:12},(_,i)=>entry(i+1));
  Object.assign(VOCABULARY_CATALOG,{books:[{id:'book',title:'Wordbook'}],units:[{bookId:'book',id:'chapter',title:'Confirmed theme',kind:'chapter'},{bookId:'book',id:'group',title:'Group 1',parentId:'chapter',kind:'group',entryIds:entries.map(e=>e.id),totalSourceWords:12,contentStatus:'complete'}],memberships:entries.map((e,i)=>({bookId:'book',unitId:'group',entryId:e.id,order:i+1})),entries});
  const state: TestGroupLearnState={vocabulary:[],vocabularyStates:[],vocabularyEvidence:[],vocabularyReviews:[],vocabularyActivities:[],vocabularySessions:[],wordbookProgress:[],wordbookEnrollments:[],vocabularyImportBatches:[],plans:[],settings:{}};
  mocks.fb={state,stateRef:{current:state},loadVocabularyCatalog:vi.fn(async()=>true),saveVocabularyLearning:vi.fn(async()=>true)};
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(async()=>{vi.useRealTimers();cleanup();await act(async()=>{await Promise.resolve();});Object.assign(VOCABULARY_CATALOG,structuredClone(original));vi.restoreAllMocks();});
function Location(){const location=useLocation();return <output aria-label="Route">{location.pathname+location.search}</output>;}
function mount(url=path){return render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/vocabulary/wordbooks/:bookId/groups/:unitId/learn" element={<VocabularyGroupLearnPage/>}/></Routes><Location/></MemoryRouter>);}

test('list layout shows only the fixed batch and selecting a word does not mark it viewed',async()=>{
  const batch=buildLearningBatch(mocks.fb.state,'book','group',0,10,'dictation');
  mocks.fb.state.plans=[{id:'list-plan',kind:'vocabulary',status:'in_progress',target:{type:'vocabulary',mode:'learning-batch',selectionPolicy:'exact',assessmentMode:'dictation',...batch.selection}}];
  mount(`${path}?planId=list-plan`);
  await screen.findByRole('heading',{name:'Word 1'});
  await userEvent.click(screen.getByRole('button',{name:'List'}));
  const list=screen.getByRole('region',{name:'Batch word list'});
  expect(within(list).getAllByRole('listitem')).toHaveLength(10);
  expect(within(list).queryByText('Word 11')).not.toBeInTheDocument();
  await userEvent.click(within(list).getByRole('button',{name:'5 Word 5'}));
  expect(screen.getByLabelText('Route')).toHaveTextContent('word=word-5');
  expect(screen.getByLabelText('Route')).toHaveTextContent('layout=list');
  expect(screen.getByText('Viewed 0 / 10')).toBeInTheDocument();
  const assessment=new URL(screen.getByRole('link',{name:'Start dictation · 10 words'}).getAttribute('href')!,'https://local.test');
  expect(JSON.parse(assessment.searchParams.get('batchCards')!)).toEqual(batch.selection.cards);
  await userEvent.click(screen.getByRole('button',{name:'Open card'}));
  expect(screen.getByRole('heading',{name:'Word 5'})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Cards'})).toHaveAttribute('aria-pressed','true');
});

test('assessment scope and type produce one explicit start link without changing learning progress', async () => {
  const before = structuredClone(mocks.fb.state);
  mount(`${path}?word=word-12&batchSize=1`);
  await screen.findByRole('heading', { name: 'Word 12' });
  const scope = screen.getByRole('group', { name: 'Assessment scope' });
  expect(within(scope).getByRole('button', { name: 'This batch · 1 word' })).toHaveAttribute('aria-pressed', 'true');
  const start = screen.getByRole('link', { name: 'Start dictation · 1 word' });
  expect(JSON.parse(new URL(start.getAttribute('href')!, 'https://test.local').searchParams.get('batchCards')!)).toEqual([{ entryId: 'word-12', senseId: 'sense-12' }]);
  await userEvent.click(screen.getByRole('combobox', { name: 'Test type' }));
  await userEvent.click(screen.getByRole('option', { name: 'Meaning recall' }));
  expect(new URL(screen.getByRole('link', { name: 'Start meaning recall · 1 word' }).getAttribute('href')!, 'https://test.local').searchParams.get('mode')).toBe('definition');
  fireEvent.click(within(scope).getByRole('button', { name: 'Whole group · 12 words' }));
  const groupUrl = new URL(screen.getByRole('link', { name: 'Start meaning recall · 12 words' }).getAttribute('href')!, 'https://test.local');
  expect(groupUrl.searchParams.has('batchCards')).toBe(false);
  expect(groupUrl.searchParams.get('dueOnly')).toBe('false');
  expect(screen.getAllByRole('link').filter(link => link.getAttribute('href')?.startsWith('/vocabulary/study?'))).toHaveLength(1);
  expect(mocks.fb.state).toEqual(before);
  expect(mocks.fb.saveVocabularyLearning).not.toHaveBeenCalled();
});

test('whole-group specialist tests disclose partial coverage and cannot silently shrink the current batch', async () => {
  VOCABULARY_CATALOG.entries[1].term = 'example';
  Object.assign(VOCABULARY_CATALOG.entries[1].senses[0], { source: 'Personal note', example: 'Example 2 is a useful sentence.' });
  mount();
  await screen.findByRole('heading', { name: 'Word 1' });
  await userEvent.click(screen.getByRole('combobox', { name: 'Test type' }));
  expect(screen.queryByRole('option', { name: /Sentence gaps/ })).not.toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  fireEvent.click(screen.getByRole('button', { name: 'Whole group · 12 words' }));
  await userEvent.click(screen.getByRole('combobox', { name: 'Test type' }));
  await userEvent.click(screen.getByRole('option', { name: 'Sentence gaps · 1/12' }));
  expect(screen.getByRole('link', { name: 'Start sentence gaps · 1 word' })).toHaveAttribute('href', expect.stringContaining('mode=cloze'));
  expect(screen.getByText(/1 of 12 words.*sentence-gap/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'This batch · 10 words' }));
  expect(screen.getByRole('link', { name: 'Start dictation · 10 words' })).toHaveAttribute('href', expect.stringContaining('batchCards='));
});

test('card motion keeps rapid navigation immediate and cancels obsolete animations', async () => {
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel, finished: Promise.resolve() }));
  const previousAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
  let reduce = false;
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', () => ({ get matches() { return reduce; }, addEventListener: (_: string, listener: () => void) => listeners.add(listener), removeEventListener: (_: string, listener: () => void) => listeners.delete(listener) }));
  try {
    const view = mount();
    await screen.findByRole('heading', { name: 'Word 1' });
    const play = screen.getByRole('button', { name: 'Play Word 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Next word' }));
    expect(screen.getByRole('heading', { name: 'Word 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play Word 2' })).toBe(play);
    expect(animate).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Next word' }));
    expect(screen.getByRole('heading', { name: 'Word 3' })).toBeInTheDocument();
    expect(cancel).toHaveBeenCalled();
    reduce = true;
    act(() => { listeners.forEach(listener => listener()); });
    animate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Previous word' }));
    expect(screen.getByRole('heading', { name: 'Word 2' })).toBeInTheDocument();
    expect(animate).not.toHaveBeenCalled();
    view.unmount();
    expect(listeners.size).toBe(0);
  } finally {
    if (previousAnimate) Object.defineProperty(Element.prototype, 'animate', previousAnimate);
    else delete (Element.prototype as Partial<Element>).animate;
    vi.unstubAllGlobals();
  }
});

test('a fully viewed final batch presents completion instead of dead end navigation', async () => {
  mocks.fb.state.wordbookProgress = [{ bookId: 'book', unitId: 'group', learning: { viewedEntryIds: ['word-12'], currentEntryId: 'word-12', updatedAt: '2026-01-01' } } as unknown as VocabularyStore['wordbookProgress'][number]];
  mount(`${path}?batchSize=1`);
  await screen.findByRole('heading', { name: 'Word 12' });
  expect(screen.getByText('Batch viewed')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Viewed' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Next word' })).toBeDisabled();
  expect(screen.getByRole('link', { name: 'Start dictation · 1 word' })).toBeInTheDocument();
  expect(screen.getByRole('progressbar', { name: 'Words viewed in this batch' })).toHaveAttribute('value', '1');
  expect(screen.getByText('1 word viewed. Ready to test your recall?')).toBeInTheDocument();
  expect(screen.getByText('Not assessed yet')).toBeInTheDocument();
});

test('a supplementary dictionary diagram opens inside the learning copy without reserving an illustration column', async () => {
  const released = cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG, released);
  const bank = requireCatalogEntry(released, (entry) => entry.term === 'bank', 'bank');
  const member = released.memberships.find((row) => row.entryId === bank.id);
  if (!member) throw new Error('Missing membership for bank');
  mount(`/vocabulary/wordbooks/${member.bookId}/groups/${member.unitId}/learn?word=${bank.id}`);
  await screen.findByText('View diagram');
  expect(document.querySelector('#learning-meaning')).not.toHaveClass('has-visual');
  expect(screen.queryByRole('img', { name: 'bank: A bank accepting savings and offering loans' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('View diagram'));
  const image = await screen.findByRole('img', { name: 'bank: A bank accepting savings and offering loans' });
  expect(image.closest('.vocabulary-learning-copy')).toBeInTheDocument();
  expect(screen.getByText('a commercial bank', { exact: true })).toBeInTheDocument();
  fireEvent.click(screen.getByText('Usage and meaning notes'));
  expect(screen.getByRole('heading', { name: 'Compare meanings' })).toBeInTheDocument();
});

test('an inline learning illustration stays with the meaning and example, leaving notes in the secondary column', async () => {
  const released=cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG,released);
  const entry=requireCatalogEntry(released, (row)=>getVocabularyVisualPresentation(resolveVocabularyLearningContext({ createdAt: '', updatedAt: '', ...row }))==='inline', 'inline visual');
  const member=released.memberships.find((row)=>row.entryId===entry.id);
  if (!member) throw new Error('Missing membership for inline visual entry');
  const sense=resolveVocabularyLearningContext(entry).sense!;
  mount(`/vocabulary/wordbooks/${member.bookId}/groups/${member.unitId}/learn?word=${entry.id}&sense=${encodeURIComponent(sense.id)}`);
  await screen.findByRole('heading',{name:entry.term});
  expect(document.querySelector('.vocabulary-learning-primary .vocabulary-learning-visual')).not.toBeNull();
  expect(document.querySelector('.vocabulary-learning-secondary .vocabulary-learning-visual')).toBeNull();
  expect(document.querySelector('#learning-meaning')).toHaveClass('has-visual');
});

test('recall first hides the answer until revealed and resets for each word without recording evidence', async () => {
  const before = structuredClone(mocks.fb.state);
  mount();
  await screen.findByRole('heading', { name: 'Word 1' });
  fireEvent.click(screen.getByRole('button', { name: 'Recall first' }));
  expect(screen.queryByText('Meaning 1')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Mark viewed & next' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Reveal meaning' }));
  expect(screen.getByText('Meaning 1')).toBeInTheDocument();
  expect(mocks.fb.state).toEqual(before);
  expect(mocks.fb.saveVocabularyLearning).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Next word' }));
  expect(screen.queryByText('Meaning 2')).not.toBeInTheDocument();
  expect(screen.queryByText('Example 2.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Reveal meaning' }));
  expect(screen.getByText('Example 2.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Previous word' }));
  expect(screen.queryByText('Meaning 1')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Read first' }));
  expect(screen.getByText('Meaning 1')).toBeInTheDocument();
});

test('the batch checkpoint can return to an unviewed word and never counts skipped words as viewed', async () => {
  mocks.fb.state.wordbookProgress=[{bookId:'book',unitId:'group',learning:{viewedEntryIds:['word-1','word-3','word-11'],currentEntryId:'word-10',updatedAt:'2026-01-01'}} as unknown as VocabularyStore['wordbookProgress'][number]];
  mount();
  await screen.findByRole('heading', { name: 'Word 10' });
  expect(screen.getByText('2 of 10 words viewed in this batch')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Continue learning this batch' }));
  expect(screen.getByRole('heading', { name: 'Word 2' })).toBeInTheDocument();
  expect(screen.getByText('Viewed 3 / 12')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Batch 2: words 11–12' }));
  expect(screen.getByText('1 of 2 words viewed in this batch')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Next word' }));
  fireEvent.click(screen.getByRole('button', { name: 'Mark viewed' }));
  expect(screen.getByText('All 2 words viewed. Ready to test your recall?')).toBeInTheDocument();
});

test('learning cards omit dictionary references instead of presenting them as examples', async () => {
  VOCABULARY_CATALOG.entries[0].senses[0].example='Near-synonyms: see Thesaurus:adjunct';
  mount();
  await screen.findByRole('heading',{name:'Word 1'});
  const card=within(screen.getByRole('article',{name:'Current learning word'}));
  expect(card.queryByText(/Thesaurus:/)).not.toBeInTheDocument();
  expect(card.queryByRole('heading',{name:'Example'})).not.toBeInTheDocument();
  expect(card.queryByText(/An example has not been added/)).not.toBeInTheDocument();
  expect(card.getByRole('link',{name:'Word details'})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Next word'}));
  expect(card.getByRole('heading',{name:'Example'})).toBeInTheDocument();
  expect(card.getByText('Example 2.')).toBeInTheDocument();
});

test('primary assessment freezes the current ten words and preserves its plan', async () => {
  const batch=buildLearningBatch(mocks.fb.state,'book','group',0,10,'dictation');
  mocks.fb.state.plans=[{id:'plan-one',kind:'vocabulary',status:'in_progress',target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'dictation',...batch.selection,cards:batch.selection.cards}}];
  mount(`${path}?planId=plan-one`);
  await screen.findByRole('heading', { name: 'Word 1' });
  const link = await screen.findByRole('link', { name: 'Start dictation · 10 words' });
  const params = new URL(link.getAttribute('href')!, 'https://test.local').searchParams;
  expect(params.get('planId')).toBe('plan-one');
  expect(params.get('batch')).toBe('0');
  expect(JSON.parse(params.get('batchCards')!)).toHaveLength(10);
  expect(JSON.parse(params.get('batchCards')!)[0]).toEqual({ entryId: 'word-1', senseId: 'sense-1' });
});

test('last word stays in its batch so learning does not skip its assessment', async () => {
  const user = userEvent.setup();
  mount(`${path}?word=word-10`);
  await screen.findByRole('heading', { name: 'Word 10' });
  await user.click(screen.getByRole('button', { name: 'Mark viewed' }));
  expect(screen.getByRole('heading', { name: 'Word 10' })).toBeInTheDocument();
  const params = new URL(screen.getByRole('link', { name: 'Start dictation · 10 words' }).getAttribute('href')!, 'https://test.local').searchParams;
  expect(params.get('batch')).toBe('0');
});

test('viewed final word and unchanged batch do not create another save',async()=>{
  mocks.fb.state.wordbookProgress=[{bookId:'book',unitId:'group',learning:{viewedEntryIds:['word-12'],currentEntryId:'word-12',updatedAt:'2026-01-01'}} as unknown as VocabularyStore['wordbookProgress'][number]];
  mount();await screen.findByRole('heading',{name:'Word 12'});
  expect(screen.getByRole('button',{name:'Viewed'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Viewed'}));
  fireEvent.click(screen.getByRole('button',{name:'Viewed'}));
  fireEvent.click(screen.getByRole('button',{name:'Batch 2: words 11–12'}));
  expect(screen.getByRole('heading',{name:'Word 12'})).toBeInTheDocument();
  expect(mocks.fb.saveVocabularyLearning).not.toHaveBeenCalled();
  expect(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')).toBeNull();
});

test('revisiting a viewed word keeps marking disabled while navigation remains available',async()=>{
  mocks.fb.state.wordbookProgress=[{bookId:'book',unitId:'group',learning:{viewedEntryIds:['word-1'],currentEntryId:'word-1',updatedAt:'2026-01-01'}} as unknown as VocabularyStore['wordbookProgress'][number]];
  mount();await screen.findByRole('heading',{name:'Word 1'});
  expect(await screen.findByRole('button',{name:'Viewed'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Batch 1: words 1–10'}));
  expect(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Viewed'}));
  expect(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Next word'}));
  expect(screen.getByRole('heading',{name:'Word 2'})).toBeInTheDocument();
  expect(screen.getByText('Viewed 1 / 12')).toBeInTheDocument();
});

test('learning returns to the actual filtered word list rather than the wordbook ancestor',async()=>{
  const source='/vocabulary/wordbooks/book/groups/group/words?search=Word&page=1';
  mount(`${path}?returnTo=${encodeURIComponent(source)}`);
  await screen.findByRole('heading',{name:'Word 1'});
  expect(screen.getByRole('link',{name:'Back to group words'})).toHaveAttribute('href',source);
});

test('word and batch navigation preserve the browser entry return state',async()=>{
  const source='/vocabulary/history/session-one';
  render(<MemoryRouter initialEntries={[{pathname:path,state:{vocabularyReturn:{owner:'account-one',url:source}}}]}><Routes><Route path="/vocabulary/wordbooks/:bookId/groups/:unitId/learn" element={<VocabularyGroupLearnPage/>}/></Routes><Location/></MemoryRouter>);
  await screen.findByRole('heading',{name:'Word 1'});
  fireEvent.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  fireEvent.click(screen.getByRole('button',{name:'Batch 2: words 11–12'}));
  expect(screen.getByRole('link',{name:'Back to session word list'})).toHaveAttribute('href',source);
  expect(screen.getByLabelText('Route')).toHaveTextContent('word=word-11');
});

test('learns a source-ordered batch, keeps theme truthful and separates browsing from assessment',async()=>{
  const before=JSON.stringify(mocks.fb.state);
  mount();
  await screen.findByRole('heading',{name:'Word 1'});
  expect(screen.getByText('Wordbook / Confirmed theme / Group 1')).toBeInTheDocument();
  expect(screen.getByText('Batch 1 of 2 · Words 1–10')).toBeInTheDocument();
  expect(screen.getByText('Viewed 0 / 12')).toBeInTheDocument();
  expect(screen.getByText('Not assessed yet')).toBeInTheDocument();
  expect(screen.queryByText('Meronym: stock animal')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Whole group · 12 words'}));
  expect(screen.getByRole('link',{name:'Start dictation · 12 words'})).toHaveAttribute('href',expect.stringContaining('mode=dictation'));
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
  expect(mocks.fb.saveVocabularyLearning).not.toHaveBeenCalled();
  await userEvent.setup().click(screen.getByRole('button',{name:'Mark viewed & next'}));
  expect(screen.getByRole('heading',{name:'Word 2'})).toBeInTheDocument();
  expect(screen.getByText('Viewed 1 / 12')).toBeInTheDocument();
  await screen.findByText('Progress saved');
  expect(mocks.fb.saveVocabularyLearning).toHaveBeenCalledWith('book','group',expect.objectContaining({viewedEntryIds:['word-1'],currentEntryId:'word-2'}),{onError:expect.any(Function)});
  expect(JSON.stringify(mocks.fb.state)).toBe(before);
});

test('restores saved position, ignores unavailable viewed words and offers ten-word batch navigation',async()=>{
  mocks.fb.state.wordbookProgress=[{id:'progress',bookId:'book',unitId:'group',status:'in_progress',completedEntryIds:[],updatedAt:'2026-01-01',learning:{viewedEntryIds:['word-1','removed'],currentEntryId:'word-11',updatedAt:'2026-01-01'}}];
  mount();
  await screen.findByRole('heading',{name:'Word 11'});
  expect(screen.getByText('Batch 2 of 2 · Words 11–12')).toBeInTheDocument();
  expect(screen.getByText('Viewed 1 / 12')).toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole('button',{name:'Batch 1: words 1–10'}));
  expect(screen.getByRole('heading',{name:'Word 1'})).toBeInTheDocument();
  await waitFor(()=>expect(mocks.fb.saveVocabularyLearning).toHaveBeenLastCalledWith('book','group',expect.objectContaining({currentEntryId:'word-1'}),{onError:expect.any(Function)}),{timeout:3500});
});

test('failed save retains position and retries without claiming completion or changing assessment',async()=>{
  mocks.fb.saveVocabularyLearning.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  mount();await screen.findByRole('heading',{name:'Word 1'});
  await userEvent.setup().click(screen.getByRole('button',{name:'Mark viewed & next'}));
  expect(screen.getByRole('heading',{name:'Word 2'})).toBeInTheDocument();
  expect(await screen.findByRole('alert')).toHaveTextContent('Progress could not be saved');
  expect(screen.queryByText('Progress saved')).not.toBeInTheDocument();
  expect(screen.getByText('Not assessed yet')).toBeInTheDocument();
  await userEvent.setup().click(screen.getByRole('button',{name:'Retry save'}));
  expect(mocks.fb.saveVocabularyLearning).toHaveBeenCalledTimes(2);
  await screen.findByText('Progress saved');
  expect(mocks.fb.state.vocabularyEvidence).toHaveLength(0);
  expect(mocks.fb.state.vocabularyReviews).toHaveLength(0);
});

test('keeps pending navigation on return and links details back to current word',async()=>{
  mocks.fb.saveVocabularyLearning.mockResolvedValue(false);
  const view=mount();await screen.findByRole('heading',{name:'Word 1'});
  await userEvent.setup().click(screen.getByRole('button',{name:'Mark viewed & next'}));
  expect(screen.getByRole('link',{name:'Word details'})).toHaveAttribute('href',expect.stringContaining(encodeURIComponent(`${path}?word=word-2`)));
  await screen.findByRole('button',{name:'Retry save'});
  view.unmount();mount();await screen.findByRole('heading',{name:'Word 2'});
  expect(screen.getByRole('button',{name:'Retry save'})).toBeInTheDocument();
});

test('late save cannot leak progress into another account',async()=>{
  let resolve!:(value:boolean)=>void;
  mocks.fb.saveVocabularyLearning.mockImplementation(()=>new Promise<boolean>(r=>{resolve=r;}));
  const view=mount();await screen.findByRole('heading',{name:'Word 1'});
  await userEvent.setup().click(screen.getByRole('button',{name:'Mark viewed & next'}));
  await waitFor(()=>expect(mocks.fb.saveVocabularyLearning).toHaveBeenCalled());
  expect(screen.getByRole('button',{name:'Mark viewed & next'})).toBeEnabled();
  mocks.owner='account-two';view.rerender(<MemoryRouter initialEntries={[path]}><Routes><Route path="/vocabulary/wordbooks/:bookId/groups/:unitId/learn" element={<VocabularyGroupLearnPage/>}/></Routes></MemoryRouter>);
  resolve(true);
  await waitFor(()=>expect(screen.getByRole('heading',{name:'Word 1'})).toBeInTheDocument());
  expect(screen.getByText('Viewed 0 / 12')).toBeInTheDocument();
  expect(screen.queryByText('Progress saved')).not.toBeInTheDocument();
});

test('rapid navigation remains immediate and saves only the latest durable snapshot',async()=>{
  const user = userEvent.setup();
  mount();await screen.findByRole('heading',{name:'Word 1'});
  await user.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  await screen.findByRole('heading',{name:'Word 2'});
  await user.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  await screen.findByRole('heading',{name:'Word 3'});
  await user.click(screen.getByRole('button',{name:'Batch 2: words 11–12'}));
  expect(screen.getByRole('heading',{name:'Word 11'})).toBeInTheDocument();
  expect(screen.getByText('Viewed 2 / 12')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Previous word'})).toBeEnabled();
  expect(mocks.fb.saveVocabularyLearning).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')!)).toMatchObject({currentEntryId:'word-11',viewedEntryIds:['word-1','word-2']});
  await waitFor(()=>expect(mocks.fb.saveVocabularyLearning).toHaveBeenCalledTimes(1),{timeout:3500});
  expect(mocks.fb.saveVocabularyLearning).toHaveBeenLastCalledWith('book','group',expect.objectContaining({currentEntryId:'word-11',viewedEntryIds:['word-1','word-2']}),{onError:expect.any(Function)});
});

test('a stale successful save cannot clear newer progress or claim it is saved',async()=>{
  let resolve!:(value:boolean)=>void;
  mocks.fb.saveVocabularyLearning.mockImplementationOnce(()=>new Promise<boolean>(r=>{resolve=r;})).mockResolvedValue(false);
  mount();await screen.findByRole('heading',{name:'Word 1'});
  fireEvent.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  await waitFor(()=>expect(mocks.fb.saveVocabularyLearning).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  fireEvent.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  expect(screen.getByRole('heading',{name:'Word 4'})).toBeInTheDocument();
  expect(mocks.fb.saveVocabularyLearning).toHaveBeenCalledTimes(1);
  await act(async()=>resolve(true));
  await screen.findByRole('button',{name:'Retry save'});
  expect(screen.queryByText('Progress saved')).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')!)).toMatchObject({currentEntryId:'word-4',viewedEntryIds:['word-1','word-2','word-3']});
  mocks.fb.saveVocabularyLearning.mockResolvedValue(true);
  fireEvent.click(screen.getByRole('button',{name:'Retry save'}));
  await screen.findByText('Progress saved');
  expect(mocks.fb.saveVocabularyLearning).toHaveBeenLastCalledWith('book','group',expect.objectContaining({currentEntryId:'word-4',viewedEntryIds:['word-1','word-2','word-3']}),{onError:expect.any(Function)});
});

test('loading errors retry and archived-only groups have a useful next step',async()=>{
  mocks.fb.loadVocabularyCatalog.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  (VOCABULARY_CATALOG.entries as unknown as VocabularyEntry[]).forEach(e=>{e.tags=['archived'];});
  mount();await screen.findByRole('button',{name:'Retry group'});
  await userEvent.setup().click(screen.getByRole('button',{name:'Retry group'}));
  expect(await screen.findByText('No active words are available in this group.')).toBeInTheDocument();
  expect(screen.getByRole('link',{name:'View group words'})).toBeInTheDocument();
});

test('manual mastery counts as mastered in the strip but is not an assessment, and specialist modes show available subsets',async()=>{
  mocks.fb.state.vocabularyStates=[{entryId:'word-1',senseId:'sense-1',manualStatus:'mastered',statusSource:'manual',dimensions:{},wrong:{active:false,modes:{}},cards:{}} as unknown as VocabularyState];
  (VOCABULARY_CATALOG.entries[1] as unknown as VocabularyEntry).senses[0].source='Personal note';
  (VOCABULARY_CATALOG.entries[1] as unknown as VocabularyEntry).senses[0].example='Example 2 is a useful sentence.';
  mount();await screen.findByRole('heading',{name:'Word 1'});
  expect(screen.getByText('Not assessed yet')).toBeInTheDocument();
  expect(screen.getByText('Mastered 1 / 12 · 1 set by you')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Whole group · 12 words'}));
  expect(screen.getByRole('link',{name:'Start dictation · 12 words'})).toBeInTheDocument();
  expect(screen.queryByRole('option',{name:'Sentence gaps'})).not.toBeInTheDocument();
});

test('missing theme metadata retains source chapter and group names',async()=>{
  (VOCABULARY_CATALOG.units[0] as unknown as { title: string }).title='Chapter 3';
  mount();await screen.findByRole('heading',{name:'Word 1'});
  expect(screen.getByText('Wordbook / Chapter 3 / Group 1')).toBeInTheDocument();
  expect(screen.queryByText('Confirmed theme')).not.toBeInTheDocument();
});

test('successful save after leaving clears pending device progress',async()=>{
  let resolve!:(value:boolean)=>void;
  mocks.fb.saveVocabularyLearning.mockImplementation(()=>new Promise<boolean>(r=>{resolve=r;}));
  const view=mount();await screen.findByRole('heading',{name:'Word 1'});
  await userEvent.setup().click(screen.getByRole('button',{name:'Mark viewed & next'}));
  expect(mocks.fb.saveVocabularyLearning).not.toHaveBeenCalled();
  view.unmount();resolve(true);
  await waitFor(()=>expect(sessionStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')).toBeNull());
  expect(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')).toBeNull();
});

test('keeps both viewed words when the first click happens as the learning card appears',async()=>{
  vi.useFakeTimers();
  mocks.onCardReady=()=>screen.getByRole('button',{name:'Mark viewed & next'}).click();
  await act(async()=>{mount();});
  expect(screen.getByRole('heading',{name:'Word 2'})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  expect(screen.getByRole('heading',{name:'Word 3'})).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')!)).toMatchObject({currentEntryId:'word-3',viewedEntryIds:['word-1','word-2']});
  expect(screen.getByText('Viewed 2 / 12')).toBeInTheDocument();
  vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');
  fireEvent(document,new Event('visibilitychange'));
  expect(mocks.fb.saveVocabularyLearning).toHaveBeenCalledWith('book','group',expect.objectContaining({currentEntryId:'word-3',viewedEntryIds:['word-1','word-2']}),{onError:expect.any(Function)});
  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
  expect(screen.getByText('Progress saved')).toBeInTheDocument();
});

test('retains an immediate first-click draft for its owner when accounts change',async()=>{
  vi.useFakeTimers();
  mocks.onCardReady=()=>screen.getByRole('button',{name:'Mark viewed & next'}).click();
  let view!: ReturnType<typeof mount>;
  await act(async()=>{view=mount();});
  expect(screen.getByRole('heading',{name:'Word 2'})).toBeInTheDocument();
  mocks.owner='account-two';
  view.rerender(<MemoryRouter initialEntries={[path]}><Routes><Route path="/vocabulary/wordbooks/:bookId/groups/:unitId/learn" element={<VocabularyGroupLearnPage/>}/></Routes></MemoryRouter>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
  expect(screen.getByRole('heading',{name:'Word 1'})).toBeInTheDocument();
  expect(screen.getByText('Viewed 0 / 12')).toBeInTheDocument();
  expect(mocks.fb.saveVocabularyLearning).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')!)).toMatchObject({currentEntryId:'word-2',viewedEntryIds:['word-1']});
  expect(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-two:book:group')).toBeNull();
});

test('hiding the page flushes the latest draft before the debounce expires',async()=>{
  mount();await screen.findByRole('heading',{name:'Word 1'});
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  fireEvent.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  expect(mocks.fb.saveVocabularyLearning).not.toHaveBeenCalled();
  vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');
  fireEvent(document,new Event('visibilitychange'));
  expect(mocks.fb.saveVocabularyLearning).toHaveBeenCalledWith('book','group',expect.objectContaining({currentEntryId:'word-3',viewedEntryIds:['word-1','word-2']}),{onError:expect.any(Function)});
  await act(async()=>{await vi.advanceTimersByTimeAsync(1);});
  expect(screen.getByText('Progress saved')).toBeInTheDocument();
});

test('a new account never flushes the previous account debounce draft',async()=>{
  const view=mount();await screen.findByRole('heading',{name:'Word 1'});
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button',{name:'Mark viewed & next'}));
  mocks.owner='account-two';
  view.rerender(<MemoryRouter initialEntries={[path]}><Routes><Route path="/vocabulary/wordbooks/:bookId/groups/:unitId/learn" element={<VocabularyGroupLearnPage/>}/></Routes></MemoryRouter>);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByRole('heading',{name:'Word 1'})).toBeInTheDocument();
  expect(mocks.fb.saveVocabularyLearning).not.toHaveBeenCalled();
  expect(screen.getByText('Viewed 0 / 12')).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-one:book:group')!)).toMatchObject({currentEntryId:'word-2',viewedEntryIds:['word-1']});
  expect(localStorage.getItem('fieldbook:vocabulary-learning-pending:account-two:book:group')).toBeNull();
  vi.useRealTimers();
});

test('changing a selected word set cannot reuse another set’s assessment cards',async()=>{
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
  const selected=(id:string)=>`${path}?selectedEntryIds=${encodeURIComponent(JSON.stringify([id]))}`;
  render(<MemoryRouter initialEntries={[selected('word-1')]}><Routes><Route path="/vocabulary/wordbooks/:bookId/groups/:unitId/learn" element={<VocabularyGroupLearnPage/>}/></Routes><Link to={selected('word-3')}>Choose another word</Link></MemoryRouter>);
  await screen.findByRole('heading',{name:'Word 1'});
  const cards=()=>JSON.parse(new URL(screen.getByRole('link',{name:/^Start /}).getAttribute('href')!,'http://local.test').searchParams.get('batchCards')!);
  expect(cards()).toEqual([{entryId:'word-1',senseId:'sense-1'}]);
  await userEvent.setup().click(screen.getByRole('link',{name:'Choose another word'}));
  await screen.findByRole('heading',{name:'Word 3'});
  expect(cards()).toEqual([{entryId:'word-3',senseId:'sense-3'}]);
  expect(mocks.fb.state.vocabularyEvidence).toHaveLength(0);
});

test('a direct learning link assesses the explicit meaning displayed on its card',async()=>{
  const released=cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG,released);
  const entry=requireCatalogEntry(released, (row)=>row.term==='book', 'book');
  const selected='kaikki:7d09dc41b99ae33c32';
  mount(`/vocabulary/wordbooks/ielts-listening-essentials/groups/ielts-listening-essentials-chapter-04-group-01/learn?word=${entry.id}&sense=${encodeURIComponent(selected)}`);
  await screen.findByRole('heading',{name:'book'});
  expect(screen.getByRole('link',{name:'Word details'})).toHaveAttribute('href',expect.stringContaining(`senseId=${encodeURIComponent(selected)}`));
  const assessment=new URL(screen.getByRole('link',{name:/^Start /}).getAttribute('href')!,'http://local.test');
  expect((JSON.parse(assessment.searchParams.get('batchCards')!) as Array<{ entryId: string; senseId: string }>).find(ref=>ref.entryId===entry.id)?.senseId).toBe(selected);
});

test('an unavailable explicit meaning cannot launch an assessment for a different fallback',async()=>{
  mount(`${path}?word=word-1&sense=removed-meaning`);
  await screen.findByRole('heading',{name:'Word 1'});
  expect(screen.getByText('This selected meaning could not be loaded. Retry to restore this batch.')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:/^Start /})).toBeDisabled();
  expect(screen.queryByRole('link',{name:/^Start /})).not.toBeInTheDocument();
});

test('multiple meanings preserve explicit selection in the details return link and clear it for the next word',async()=>{
  const released=cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG,released);
  const book=requireCatalogEntry(released, (e)=>e.term==='book', 'book');
  const url=`/vocabulary/wordbooks/ielts-listening-essentials/groups/ielts-listening-essentials-chapter-04-group-01/learn?word=${book.id}`;
  mount(url);
  await screen.findByRole('heading',{name:'book'});
  const meaningButtons=screen.getAllByRole('button',{name:/Meaning \d/});
  expect(meaningButtons.length).toBeGreaterThan(1);
  expect(screen.getByLabelText('Meanings to learn')).toHaveTextContent('Each meaning keeps its own review progress.');
  expect(meaningButtons.every(button=>Boolean(button.querySelector('.vocabulary-learning-meaning-preview')?.textContent))).toBe(true);
  expect(meaningButtons.filter(button=>button.getAttribute('aria-pressed')==='true')).toHaveLength(1);
  await userEvent.setup().click(screen.getByRole('button',{name:'Recall first'}));
  expect(screen.getByLabelText('Meanings to learn').querySelector('.vocabulary-learning-meaning-preview')).toBeNull();
  await userEvent.setup().click(screen.getByRole('button',{name:'Reveal meaning'}));
  expect(screen.getByLabelText('Meanings to learn').querySelector('.vocabulary-learning-meaning-preview')).not.toBeNull();
  await userEvent.setup().click(screen.getByRole('button',{name:'Read first'}));
  await userEvent.setup().click(meaningButtons.find(button=>button.textContent?.includes('noun'))!);
  const assessment = new URL(screen.getByRole('link', { name: /^Start / }).getAttribute('href')!, 'http://local.test');
  expect((JSON.parse(assessment.searchParams.get('batchCards')!) as Array<{ entryId: string; senseId: string }>).find(ref => ref.entryId === book.id)?.senseId).toBe('kaikki:7d09dc41b99ae33c32');
  expect(screen.getByRole('link',{name:'Word details'}).getAttribute('href')).toContain('senseId=kaikki%3A7d09dc41b99ae33c32');
  const details=new URL(screen.getByRole('link',{name:'Word details'}).getAttribute('href')!,'http://local.test');
  expect(new URL(details.searchParams.get('returnTo')!,'http://local.test').searchParams.get('sense')).toBe('kaikki:7d09dc41b99ae33c32');
  expect(screen.getByRole('link',{name:'Practise this meaning'})).toHaveAttribute('href',expect.stringContaining('senseId=kaikki%3A7d09dc41b99ae33c32'));
  await userEvent.setup().click(screen.getByRole('button',{name:'Next word'}));
  expect(screen.getByLabelText('Route')).not.toHaveTextContent('sense=');
  expect(mocks.fb.state.vocabularyEvidence).toHaveLength(0);
});

test('paste learning card uses the existing complete reviewed meaning, example and combinations', async () => {
  const released=cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG,released);
  const paste=requireCatalogEntry(released, (e)=>e.term==='paste', 'paste');
  mount(`/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-12-group-02/learn?word=${paste.id}`);
  await screen.findByRole('heading',{name:'paste'});
  expect(screen.getByText((_, node) => node?.matches('.vocabulary-learning-example p') === true && node.textContent === 'Mix the flour and water into a smooth paste.')).toBeInTheDocument();
  expect(screen.getByText('tomato paste')).toBeInTheDocument();
  expect(screen.queryByText('A soft moist mixture, in particular:')).not.toBeInTheDocument();
});

test('law-group teaching shows useful contrasts and opens practice for the exact displayed meaning', async () => {
  const released=cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG,released);
  const controversy=requireCatalogEntry(released, (entry)=>entry.term==='controversy', 'controversy');
  const url=`/vocabulary/wordbooks/ielts-vocabulary/groups/ielts-vocabulary-chapter-17-group-01/learn?word=${controversy.id}`;
  const before=structuredClone(mocks.fb.state);
  mount(url);
  await screen.findByRole('heading',{name:'controversy'});
  expect(screen.getByText('Strong public disagreement about an issue.')).toBeVisible();
  expect(screen.getByText((_, node) => node?.matches('.vocabulary-learning-example p') === true && node.textContent === 'The proposed policy caused controversy among residents.')).toBeVisible();
  expect(screen.getByRole('heading',{name:'Compare meanings'})).toBeVisible();
  expect(screen.getByText(/A debate is an exchange of opposing arguments/)).toBeVisible();
  const practice=new URL(screen.getByRole('link',{name:'Practise word distinctions'}).getAttribute('href')!,'https://local.test');
  expect(practice.searchParams.get('mode')).toBe('distinction');
  expect(practice.searchParams.get('entryId')).toBe(controversy.id);
  expect(practice.searchParams.get('senseId')).toBe('kaikki:a8594b6a839efa92b7');
  expect(practice.searchParams.get('bookId')).toBe('ielts-vocabulary');
  expect(mocks.fb.state).toEqual(before);
});

test('planned learning ignores URL card substitutions and keeps the account batch',async()=>{
  const batch=buildLearningBatch(mocks.fb.state,'book','group',0,10,'definition');
  mocks.fb.state.plans=[{id:'account-learning',kind:'vocabulary',status:'in_progress',target:{type:'vocabulary',mode:'learning-batch',assessmentMode:'definition',...batch.selection,cards:batch.selection.cards}}];
  mount(`/vocabulary/wordbooks/book/groups/group/learn?planId=account-learning&batch=1&batchSize=2&batchCards=${encodeURIComponent(JSON.stringify([{entryId:'word-12',senseId:'sense-12'}]))}`);
  const link=await screen.findByRole('link',{name:'Start meaning recall · 10 words'});
  const url=new URL(link.getAttribute('href')!,'http://local');
  expect(url.searchParams.get('planId')).toBe('account-learning');
  expect(JSON.parse(url.searchParams.get('batchCards')!)).toEqual(batch.selection.cards);
});

test('batch meaning update shows old-to-new preview with reason and post-save date/duration summary', async () => {
  const { entry, url } = legacyEscalatorPlan();
  mocks.fb.state.plans[0].dateKey = '2026-11-25';
  mocks.fb.state.plans[0].estimatedMinutes = 15;
  vi.spyOn(vocabularySessionDrafts, 'list').mockResolvedValue([]);
  mocks.fb.mutatePlans = vi.fn(async (mutate: (next: TestGroupLearnState) => void | Promise<void>) => {
    const next = structuredClone(mocks.fb.state);
    await mutate(next);
    mocks.fb.state = next; mocks.fb.stateRef.current = next;
    return true;
  });
  mount(url);
  const previewRegion = await screen.findByRole('complementary', { name: 'Batch meaning update' });
  expect(previewRegion).toHaveTextContent(/Previewing current group meanings for this 10-word task/);
  expect(previewRegion).toHaveTextContent(/15 min/);
  expect(previewRegion).toHaveTextContent(`${entry.senses[0].definition} → `);
  await userEvent.click(within(previewRegion).getByRole('button', { name: 'Update batch meanings' }));
  const savedBanner = await screen.findByRole('status', { name: 'Updated batch meanings' });
  expect(savedBanner).toHaveTextContent(/Updated \d+ word meaning/);
  expect(savedBanner).toHaveTextContent(/15 min/);
  expect(savedBanner).toHaveTextContent('A moving staircase that carries people between levels.');
});

test('frozen promotion task with legacy saved entry previews Society and economy Group 1 meaning and reacts to catalog revision updates', async () => {
  const released = cloneVocabularyCatalogData();
  const scope = { bookId: 'ielts-vocabulary', unitId: 'ielts-vocabulary-chapter-16-group-01' };
  const promotion = structuredClone(requireCatalogEntry(released, (row) => row.term === 'promotion', 'promotion'));
  const member = released.memberships.find((row) => row.bookId === scope.bookId && row.unitId === scope.unitId && row.entryId === promotion.id);
  const unit = released.units.find((row) => row.bookId === scope.bookId && row.id === scope.unitId);
  const book = released.books.find((row) => row.id === scope.bookId);
  if (!member || !unit || !book) throw new Error('Missing promotion catalog fixture');

  // Start with metadata-only catalog + legacy saved promotion (distinctions: [] + :membership source) and frozen old task.
  VOCABULARY_CATALOG.books = [book];
  VOCABULARY_CATALOG.units = [unit];
  VOCABULARY_CATALOG.entries = [];
  VOCABULARY_CATALOG.memberships = [];
  mocks.fb.state.vocabulary = [{
    ...promotion,
    senses: promotion.senses.map(sense => ({ ...sense, distinctions: [] })),
    sources: [{ type: 'wordbook', bookId: scope.bookId, unitId: scope.unitId, id: `${scope.bookId}:${scope.unitId}:${promotion.id}:membership` }],
  }];
  mocks.fb.state.plans = [{
    id: 'legacy-promotion-plan',
    kind: 'vocabulary',
    status: 'in_progress',
    target: {
      type: 'vocabulary',
      mode: 'learning-batch',
      selectionPolicy: 'exact',
      assessmentMode: 'dictation',
      bookId: scope.bookId,
      unitId: scope.unitId,
      batchIndex: 1,
      batchSize: 10,
      cards: [{ entryId: promotion.id, senseId: 'kaikki:93b14cc5ea123d3592' }],
    },
  }];
  mocks.fb.vocabularyCatalogRevision = 1;

  const url = `/vocabulary/wordbooks/${scope.bookId}/groups/${scope.unitId}/learn?planId=legacy-promotion-plan&word=${promotion.id}`;
  const view = mount(url);
  await screen.findByRole('heading', { name: 'promotion' });
  expect(screen.getByText('An advancement in rank or position.')).toBeVisible();

  // Once the group memberships/entries load and vocabularyCatalogRevision increments, meaningUpdate and displayCards recompute immediately.
  VOCABULARY_CATALOG.entries = [promotion];
  VOCABULARY_CATALOG.memberships = [member];
  mocks.fb.vocabularyCatalogRevision = 2;
  view.rerender(<MemoryRouter initialEntries={[url]}><Routes><Route path="/vocabulary/wordbooks/:bookId/groups/:unitId/learn" element={<VocabularyGroupLearnPage />} /></Routes><Location /></MemoryRouter>);

  expect(await screen.findByText('An event intended to increase the reach or image of a product or brand.')).toBeVisible();
  const updateBanner = screen.getByRole('complementary', { name: 'Batch meaning update' });
  expect(updateBanner).toHaveTextContent(/Previewing current group meanings/);
  expect(updateBanner).toHaveTextContent(/An advancement in rank or position\. → An event intended to increase the reach or image of a product or brand\./);
  expect(within(document.getElementById('learning-meaning')!).queryByText('An advancement in rank or position.')).not.toBeInTheDocument();
});

test('meaningful Check SVGs expose role="img" and all non-submit buttons declare type="button"', async () => {
  const released = cloneVocabularyCatalogData();
  Object.assign(VOCABULARY_CATALOG, released);
  const book = requireCatalogEntry(released, (e) => e.term === 'book', 'book');
  mocks.fb.state.wordbookProgress = [{ bookId: 'ielts-listening-essentials', unitId: 'ielts-listening-essentials-chapter-04-group-01', learning: { viewedEntryIds: [book.id], currentEntryId: book.id } } as unknown as VocabularyStore['wordbookProgress'][number]];
  const url = `/vocabulary/wordbooks/ielts-listening-essentials/groups/ielts-listening-essentials-chapter-04-group-01/learn?word=${book.id}`;
  const view = mount(url);
  await screen.findByRole('heading', { name: 'book' });

  const selectedIcon = screen.getByLabelText('Selected');
  expect(selectedIcon).toHaveAttribute('role', 'img');
  expect(screen.getByRole('group', { name: 'Group progress' })).toBeInTheDocument();

  const cardUntyped = [...view.container.querySelectorAll('button')]
    .filter(btn => !btn.textContent?.startsWith('Play '))
    .filter(btn => btn.getAttribute('type') !== 'button');
  expect(cardUntyped).toEqual([]);

  await userEvent.click(screen.getByRole('button', { name: 'List' }));
  const list = await screen.findByRole('region', { name: 'Batch word list' });
  const viewedIcon = within(list).getByLabelText('Viewed');
  expect(viewedIcon).toHaveAttribute('role', 'img');

  const listUntyped = [...view.container.querySelectorAll('button')]
    .filter(btn => !btn.textContent?.startsWith('Play '))
    .filter(btn => btn.getAttribute('type') !== 'button');
  expect(listUntyped).toEqual([]);
});

test('cards layout supports keyboard shortcuts and guards inputs, buttons, modifiers, IME, and dialogs', async () => {
  const user = userEvent.setup();
  mount();
  await screen.findByRole('heading', { name: 'Word 1' });

  expect(document.querySelector('.vocabulary-learning-shortcuts')).toBeInTheDocument();

  // ArrowRight / ArrowLeft navigate between words
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(await screen.findByRole('heading', { name: 'Word 2' })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'ArrowLeft' });
  expect(await screen.findByRole('heading', { name: 'Word 1' })).toBeInTheDocument();

  // Modifier keys and IME composition are ignored
  fireEvent.keyDown(window, { key: 'ArrowRight', ctrlKey: true });
  expect(screen.getByRole('heading', { name: 'Word 1' })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'ArrowRight', keyCode: 229 });
  expect(screen.getByRole('heading', { name: 'Word 1' })).toBeInTheDocument();

  // Events originating inside a button are ignored
  const nextBtn = screen.getByRole('button', { name: 'Next word' });
  fireEvent.keyDown(nextBtn, { key: 'ArrowRight' });
  expect(screen.getByRole('heading', { name: 'Word 1' })).toBeInTheDocument();

  // R triggers pronunciation playback
  const playSpy = vi.fn();
  screen.getByRole('button', { name: 'Play Word 1' }).addEventListener('click', playSpy);
  fireEvent.keyDown(window, { key: 'r' });
  expect(playSpy).toHaveBeenCalledTimes(1);

  // Recall first: Space reveals meaning, then Space plays pronunciation; Enter reveals or marks viewed & advances
  await user.click(screen.getByRole('button', { name: 'Recall first' }));
  expect(screen.queryByText('Meaning 1')).not.toBeInTheDocument();
  fireEvent.keyDown(window, { key: ' ' });
  expect(screen.getByText('Meaning 1')).toBeInTheDocument();
  fireEvent.keyDown(window, { key: ' ' });
  expect(playSpy).toHaveBeenCalledTimes(2);

  fireEvent.keyDown(window, { key: 'Enter' });
  expect(await screen.findByRole('heading', { name: 'Word 2' })).toBeInTheDocument();
  expect(screen.getByText('Viewed 1 / 12')).toBeInTheDocument();

  // Open dialog blocks window shortcuts
  const fakeDialog = document.createElement('div');
  fakeDialog.setAttribute('role', 'dialog');
  document.body.append(fakeDialog);
  try {
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByRole('heading', { name: 'Word 2' })).toBeInTheDocument();
  } finally {
    fakeDialog.remove();
  }
});
